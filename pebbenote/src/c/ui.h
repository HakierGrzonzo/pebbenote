#pragma once

#include <pebble.h>

// Creates the main window and pushes it. click_config is installed on it.
void ui_init(ClickConfigProvider click_config);
void ui_deinit(void);

// Shows a centered status/dictation string in place of the note
void display_text(char *text);
// Like display_text, while there is still no note: ui_is_loading stays true
void display_waiting(char *text);
// Shows directions for signing in via the phone app's settings
void display_sign_in(void);
// Shows directions for allowing network access in the phone app
void display_permission_required(void);
// Lays out and shows the cached note lines
void display_notes(void);
// Redraws the note and scrolls so the selected line is in view
void scroll_to_selected_note(void);
// True while "Loading..." shows: nothing cached and no note from the phone yet
bool ui_is_loading(void);
// Shows in the status bar whether the phone is connected to the backend
void ui_set_online(bool online);
// Shows the cloud as offline while the watch has no Bluetooth connection to
// the phone app
void ui_set_phone_connected(bool connected);
