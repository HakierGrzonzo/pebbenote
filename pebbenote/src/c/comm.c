#include "comm.h"

#include <string.h>

#include "notes.h"
#include "ui.h"

static DictationSession *s_dictation_session;
static bool s_sign_in_required;

// How long "Sent" and errors from the phone show before the note comes back
#define SENT_CONFIRM_MS 1500
#define ERROR_SHOW_MS 5000

static AppTimer *s_status_timer;

// Shows the note we already have, e.g. after a status message
static void show_cached_note(void) {
  if (numberOfMessages == 0) {
    display_text("Note is empty");
  } else {
    display_notes();
  }
}

static void status_done(void *context) {
  s_status_timer = NULL;
  show_cached_note();
}

static void cancel_status(void) {
  if (s_status_timer != NULL) {
    app_timer_cancel(s_status_timer);
    s_status_timer = NULL;
  }
}

// Shows text in place of the note for ms
static void show_status_for(char *text, uint32_t ms) {
  cancel_status();
  display_text(text);
  s_status_timer = app_timer_register(ms, status_done, NULL);
}

static void show_error(char *text) { show_status_for(text, ERROR_SHOW_MS); }

// Largest expected inbox and outbox message sizes
static const uint32_t inbox_size = 2048;
static const uint32_t outbox_size = 512;

static void send_dictation(char *transcription) {
  DictionaryIterator *out_iter;
  AppMessageResult result = app_message_outbox_begin(&out_iter);

  if (result != APP_MSG_OK) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "Failed to app_message_outbox_begin");
    return;
  }
  dict_write_cstring(out_iter, MESSAGE_KEY_Dictation, transcription);
  dict_write_end(out_iter);

  result = app_message_outbox_send();
  if (result != APP_MSG_OK) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "Failed to send the message");
    return;
  }
  APP_LOG(APP_LOG_LEVEL_INFO, "Message sent");
  display_text("Sending...");
}

// Deletes are batched and sent once the user stops deleting for this long
#define DELETE_DEBOUNCE_MS 1500

// Each index is relative to the note after the earlier deletes were applied
static uint8_t s_pending_deletes[MAX_MESSAGES];
static uint8_t s_pending_count;
static AppTimer *s_delete_timer;
// A batch was sent and the phone hasn't replied with the updated note yet
static bool s_delete_in_flight;

// Give up waiting for the phone after this long and exit anyway
#define EXIT_TIMEOUT_MS 5000

static bool s_exit_requested;
static AppTimer *s_exit_timer;

static void exit_app(void) {
  if (s_exit_timer != NULL) {
    app_timer_cancel(s_exit_timer);
    s_exit_timer = NULL;
  }
  window_stack_pop_all(true);
}

static void exit_timeout(void *context) {
  s_exit_timer = NULL;
  APP_LOG(APP_LOG_LEVEL_WARNING, "Phone didn't confirm the deletes, exiting anyway");
  exit_app();
}

static void finish_exit_if_requested(void) {
  if (s_exit_requested) {
    exit_app();
  }
}

static void send_pending_deletes(void *context) {
  s_delete_timer = NULL;
  uint8_t count = s_pending_count;
  s_pending_count = 0;
  if (count == 0) {
    return;
  }

  DictionaryIterator *out_iter;
  AppMessageResult result = app_message_outbox_begin(&out_iter);
  if (result != APP_MSG_OK) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "Failed to app_message_outbox_begin");
    show_error("Failed to reach phone");
    finish_exit_if_requested();
    return;
  }
  dict_write_data(out_iter, MESSAGE_KEY_DeleteLine, s_pending_deletes, count);
  dict_write_end(out_iter);

  result = app_message_outbox_send();
  if (result != APP_MSG_OK) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "Failed to send the delete message");
    show_error("Failed to reach phone");
    finish_exit_if_requested();
    return;
  }
  s_delete_in_flight = true;
}

bool comm_is_exiting(void) { return s_exit_requested; }

// A switch waiting for the delete batch to leave the outbox, 0 when none is
static int8_t s_pending_switch;
// A switch was asked for and its note hasn't arrived yet
static bool s_switching;
// The selected line before the switch, back to it when the switch fails
static uint8_t s_selected_before_switch;

// The note stays: back to the line selected on it
static void switch_failed(void) {
  if (!s_switching) {
    return;
  }
  s_switching = false;
  selectedNote = s_selected_before_switch;
  save_selected_note();
}

static void send_switch_note(int8_t step) {
  DictionaryIterator *out_iter;
  if (app_message_outbox_begin(&out_iter) != APP_MSG_OK) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "Failed to app_message_outbox_begin");
    show_error("Failed to reach phone");
    switch_failed();
    return;
  }
  int32_t value = step;
  dict_write_int(out_iter, MESSAGE_KEY_SwitchNote, &value, sizeof(value), true);
  dict_write_end(out_iter);
  if (app_message_outbox_send() != APP_MSG_OK) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "Failed to send the switch message");
    show_error("Failed to reach phone");
    switch_failed();
  }
}

void comm_switch_note(int8_t step) {
  if (s_sign_in_required || s_exit_requested) {
    return;
  }
  cancel_status();
  s_selected_before_switch = selectedNote;
  // Coming from below starts at the top of the next note, coming from above
  // at the bottom of the previous one. The new note clamps the selection.
  selectedNote = step > 0 ? 0 : MAX_MESSAGES - 1;
  save_selected_note();
  s_switching = true;
  display_text("Switching...");

  if (s_pending_count == 0) {
    send_switch_note(step);
    return;
  }
  // AppMessage sends one message at a time, the switch goes once the batch is out
  s_pending_switch = step;
  if (s_delete_timer != NULL) {
    app_timer_cancel(s_delete_timer);
  }
  send_pending_deletes(NULL);
  if (!s_delete_in_flight) {
    // The batch didn't go, so the switch won't either
    s_pending_switch = 0;
    switch_failed();
  }
}

void comm_flush_and_exit(void) {
  if (s_pending_count == 0 && !s_delete_in_flight) {
    window_stack_pop_all(true);
    return;
  }

  s_exit_requested = true;
  cancel_status();
  display_text("Saving...");
  s_exit_timer = app_timer_register(EXIT_TIMEOUT_MS, exit_timeout, NULL);
  if (s_delete_timer != NULL) {
    app_timer_cancel(s_delete_timer);
  }
  send_pending_deletes(NULL);
}

void queue_delete_line(uint8_t index) {
  if (s_pending_count < MAX_MESSAGES) {
    s_pending_deletes[s_pending_count++] = index;
  }
  if (s_delete_timer == NULL || !app_timer_reschedule(s_delete_timer, DELETE_DEBOUNCE_MS)) {
    s_delete_timer = app_timer_register(DELETE_DEBOUNCE_MS, send_pending_deletes, NULL);
  }
}

bool comm_sign_in_required(void) { return s_sign_in_required; }

static void handle_inbox(DictionaryIterator *iter) {
  Tuple *number_on_lines = dict_find(iter, MESSAGE_KEY_NumberOfLines);

  // Whatever came after the confirmation shows instead of the note
  cancel_status();

  s_sign_in_required = dict_find(iter, MESSAGE_KEY_SignInRequired) != NULL;
  if (s_sign_in_required) {
    display_sign_in();
    return;
  }

  // Select still works, dictating again is a way to retry
  if (dict_find(iter, MESSAGE_KEY_PermissionRequired) != NULL) {
    display_permission_required();
    return;
  }

  // The phone sends the error after this
  if (dict_find(iter, MESSAGE_KEY_SwitchFailed) != NULL) {
    switch_failed();
    return;
  }

  // A note sent before the queued deletes would bring deleted lines back.
  // The phone sends a fresh note after it applies the batch.
  if (s_pending_count > 0) {
    return;
  }

  if (!number_on_lines) {
    // The action was queued, the note changes once it is applied
    if (dict_find(iter, MESSAGE_KEY_Sent) != NULL) {
      show_status_for("Sent", SENT_CONFIRM_MS);
      return;
    }
    Tuple *status_tuple = dict_find(iter, MESSAGE_KEY_Status);
    if (status_tuple && status_tuple->type == TUPLE_CSTRING) {
      show_error(status_tuple->value->cstring);
    } else {
      display_text("Failed to load notes?");
    }
    return;
  }

  if (number_on_lines->type != TUPLE_INT || number_on_lines->length != 4) {
    display_text("tuple is not int32");
    return;
  }

  APP_LOG(APP_LOG_LEVEL_DEBUG, "Got %d messages", (int)number_on_lines->value->int32);

  int32_t newCount = min(number_on_lines->value->int32, MAX_MESSAGES);
  if (newCount < 0) {
    newCount = 0;
  }

  // Stage the new lines so a malformed message can't leave messages[] half-updated
  char *newTexts[MAX_MESSAGES];
  int8_t newPrefixes[MAX_MESSAGES];

  for (int i = 0; i < newCount; i++) {
    Tuple *note_tuple = dict_find(iter, MESSAGE_KEY_Result + i);

    // Format is first byte is indent, the rest is the actual cstring
    char *newString = NULL;
    if (note_tuple && note_tuple->type == TUPLE_CSTRING && note_tuple->length >= 2) {
      newString = malloc(note_tuple->length - 1);
    }
    if (newString == NULL) {
      for (int j = 0; j < i; j++) {
        free(newTexts[j]);
      }
      display_text("Failed to load notes!");
      return;
    }

    APP_LOG(APP_LOG_LEVEL_DEBUG, "Got %s in %d byte long message", note_tuple->value->cstring + 1,
            note_tuple->length);
    memcpy(newString, note_tuple->value->cstring + 1, note_tuple->length - 1);
    newString[note_tuple->length - 2] = '\0';

    newPrefixes[i] = note_tuple->value->cstring[0];
    newTexts[i] = newString;
  }

  for (int i = 0; i < MAX_MESSAGES; i++) {
    free(messages[i].message);
    messages[i].message = i < newCount ? newTexts[i] : NULL;
    messages[i].prefix = i < newCount ? newPrefixes[i] : 0;
  }
  numberOfMessages = newCount;
  selectedNote = numberOfMessages == 0 ? 0 : min(numberOfMessages - 1, selectedNote);

  save_notes();
  if (s_switching && numberOfMessages > 0) {
    // The scroll offset is still the one of the old note
    scroll_to_selected_note();
  } else {
    display_notes();
  }
  // The shown note was changed elsewhere, like by an action. Double, the
  // short pulse is the feedback for deleting a line.
  if (!s_switching && dict_find(iter, MESSAGE_KEY_Changed) != NULL) {
    vibes_double_pulse();
  }
  s_switching = false;
}

static void inbox_received_handler(DictionaryIterator *iter, void *context) {
  // The state of the phone's connection to the backend comes on its own and
  // answers nothing the watch asked for
  Tuple *online = dict_find(iter, MESSAGE_KEY_Online);
  if (online != NULL) {
    bool is_online = online->value->int32 != 0;
    ui_set_online(is_online);
    // Without a cached note there is nothing to show until it is back
    if (!is_online && ui_is_loading()) {
      display_waiting("Offline");
    }
    return;
  }

  handle_inbox(iter);
  // With no batch queued, any reply (fresh note, status or sign in) answers the sent batch
  if (s_pending_count == 0) {
    s_delete_in_flight = false;
    finish_exit_if_requested();
  }
}

static void inbox_dropped_handler(AppMessageResult reason, void *context) {
  APP_LOG(APP_LOG_LEVEL_ERROR, "Inbox message dropped: %d", (int)reason);
}

static void outbox_sent_handler(DictionaryIterator *iter, void *context) {
  if (s_pending_switch != 0) {
    int8_t step = s_pending_switch;
    s_pending_switch = 0;
    send_switch_note(step);
  }
}

static void outbox_failed_handler(DictionaryIterator *iter, AppMessageResult reason,
                                  void *context) {
  APP_LOG(APP_LOG_LEVEL_ERROR, "Outbox message failed: %d", (int)reason);
  // Only the switch, or the delete batch it waits behind: other messages
  // failing meanwhile don't stop the switch
  if (s_pending_switch != 0 || dict_find(iter, MESSAGE_KEY_SwitchNote) != NULL) {
    switch_failed();
  }
  s_pending_switch = 0;
  show_error("Failed to reach phone");
  s_delete_in_flight = false;
  finish_exit_if_requested();
}

/******************************* Dictation API ********************************/

static void dictation_session_callback(DictationSession *session, DictationSessionStatus status,
                                       char *transcription, void *context) {
  if (status == DictationSessionStatusSuccess) {
    // Display the dictated text
    send_dictation(transcription);
  } else if (status == DictationSessionStatusFailureTranscriptionRejected ||
             status == DictationSessionStatusFailureTranscriptionRejectedWithError) {
    // The user backed out of the dictation UI
    show_cached_note();
  } else {
    // Display the reason for any error
    static char s_failed_buff[128];
    snprintf(s_failed_buff, sizeof(s_failed_buff), "Transcription failed.\n\nError ID:\n%d",
             (int)status);
    display_text(s_failed_buff);
  }
}

void start_dictation(void) {
  cancel_status();
  // NULL when the watch has no microphone or dictation isn't supported
  if (s_dictation_session == NULL) {
    display_text("Dictation unavailable");
    return;
  }
  dictation_session_start(s_dictation_session);
}

// Without the phone, its backend is out of reach too
static void app_connection_handler(bool connected) {
  ui_set_phone_connected(connected);
  // Nothing cached: say whether the first note can come
  if (ui_is_loading()) {
    display_waiting(connected ? "Loading..." : "Offline");
  }
}

void comm_init(void) {
  app_message_open(inbox_size, outbox_size);
  app_message_register_inbox_received(inbox_received_handler);
  app_message_register_inbox_dropped(inbox_dropped_handler);
  app_message_register_outbox_sent(outbox_sent_handler);
  app_message_register_outbox_failed(outbox_failed_handler);

  // Before the window loads: the cloud shows the state it starts with
  ui_set_phone_connected(connection_service_peek_pebble_app_connection());
  connection_service_subscribe((ConnectionHandlers){
      .pebble_app_connection_handler = app_connection_handler,
  });

  // Create new dictation session
  s_dictation_session = dictation_session_create(512, dictation_session_callback, NULL);
}

void comm_deinit(void) {
  connection_service_unsubscribe();
  // Free the last session data
  dictation_session_destroy(s_dictation_session);
}
