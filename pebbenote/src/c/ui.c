#include "ui.h"

#include <string.h>

#include "glance.h"
#include "notes.h"

static Window *s_main_window;
static TextLayer *s_output_layer;
static ScrollLayer *s_scroll_layer;
static StatusBarLayer *s_status_bar;
// The cloud in the status bar, crossed out while offline
static BitmapLayer *s_connection_layer;
// Offline until the phone says it's connected to the backend
static bool s_online;
// Whether the watch has a Bluetooth connection to the phone app
static bool s_phone_connected;
// Nothing cached, waiting for the first note
static bool s_loading;

bool ui_is_loading(void) { return s_loading; }
static char s_last_text[512];
static GRect s_bounds;

static void set_longer_text_hidden(bool hide) {
  for (int i = 0; i < MAX_MESSAGES; i++) {
    layer_set_hidden(text_layer_get_layer(messages[i].layer), hide);
  }
}

static void show_text(char *text, const char *font_key) {
  s_loading = false;
  Layer *layer = text_layer_get_layer(s_output_layer);
  layer_set_hidden(layer, false);
  set_longer_text_hidden(true);

  // All the height there is, text that doesn't fit isn't measured
  layer_set_frame(layer, s_bounds);
  strncpy(s_last_text, text, sizeof(s_last_text) - 1);

  text_layer_set_text_alignment(s_output_layer, GTextAlignmentCenter);
  text_layer_set_font(s_output_layer, fonts_get_system_font(font_key));
  text_layer_set_text(s_output_layer, s_last_text);

  GSize text_size = text_layer_get_content_size(s_output_layer);
  // The measured height cuts off the descenders of the last line
  int16_t height = min(text_size.h + 6, s_bounds.size.h);
  // Longer text is centered, it wouldn't fit below the usual place
  int16_t y = min(s_bounds.size.h / 2 - 24, (s_bounds.size.h - height) / 2);
  layer_set_frame(layer, GRect(0, y, s_bounds.size.w, height));
  scroll_layer_set_content_size(s_scroll_layer, s_bounds.size);
}

void display_text(char *text) { show_text(text, FONT_KEY_GOTHIC_28); }

void display_sign_in(void) {
  show_text("Sign in required\n"
            "Open the Pebble app on your phone, open pebbenote settings and "
            "tap the sign in link",
            FONT_KEY_GOTHIC_18_BOLD);
}

void display_waiting(char *text) {
  display_text(text);
  s_loading = true;
}

void display_permission_required(void) {
  show_text("Permission needed\n"
            "Open the Pebble app on your phone and allow pebbenote's "
            "network access",
            FONT_KEY_GOTHIC_18_BOLD);
}

void display_notes(void) {
  s_loading = false;
  layer_set_hidden(text_layer_get_layer(s_output_layer), true);
  set_longer_text_hidden(true);

  GFont big_font = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD);
  GFont small_font = fonts_get_system_font(FONT_KEY_GOTHIC_14);

  int yOffset = 0;
  for (int i = 0; i < numberOfMessages; i++) {
    struct MessageWithPrefix message = messages[i];
    layer_set_hidden(text_layer_get_layer(message.layer), false);
    int prefixOffset = min(message.prefix * 2, 40);
    layer_set_frame(text_layer_get_layer(message.layer),
                    GRect(prefixOffset, yOffset, s_bounds.size.w - prefixOffset, s_bounds.size.h));
    text_layer_set_text(message.layer, message.message ? message.message : "");

    GFont *fontToSet;
    GColor color;
    GColor backgroundColor;
    uint8_t margin = 0;
    if (i == selectedNote) {
      fontToSet = &big_font;
      color = GColorWhite;
      backgroundColor = GColorBlack;
      margin = 3;
    } else {
      fontToSet = &small_font;
      color = GColorBlack;
      backgroundColor = GColorWhite;
    }

    text_layer_set_font(message.layer, *fontToSet);
    text_layer_set_text_color(message.layer, color);
    text_layer_set_background_color(message.layer, backgroundColor);

    GSize text_size = text_layer_get_content_size(message.layer);
    layer_set_frame(
        text_layer_get_layer(message.layer),
        GRect(prefixOffset, yOffset, s_bounds.size.w - prefixOffset, text_size.h + 2 + margin));
    messages[i].yOffset = yOffset;

    yOffset += text_size.h + 2 + margin;
  }
  scroll_layer_set_content_size(s_scroll_layer, GSize(s_bounds.size.w, yOffset));
}

void scroll_to_selected_note(void) {
  display_notes();

  GPoint offset = GPoint(0, -messages[selectedNote].yOffset + 10);
  scroll_layer_set_content_offset(s_scroll_layer, offset, true);
}

// The middle of the clock digits in the status bar, measured on screenshots:
// round watches draw them lower than the middle of the bar
#if defined(PBL_PLATFORM_CHALK)
#define CLOCK_MIDDLE_Y 15
#elif defined(PBL_PLATFORM_GABBRO)
#define CLOCK_MIDDLE_Y 10
#else
#define CLOCK_MIDDLE_Y (STATUS_BAR_LAYER_HEIGHT / 2)
#endif

static GBitmap *s_cloud_online;
static GBitmap *s_cloud_offline;

// A cloud, crossed out when the phone or its backend is out of reach
static void show_connection(void) {
  bool online = s_online && s_phone_connected;
  bitmap_layer_set_bitmap(s_connection_layer, online ? s_cloud_online : s_cloud_offline);
}

void ui_set_online(bool online) {
  if (online == s_online) {
    return;
  }
  s_online = online;
  if (s_connection_layer != NULL) {
    show_connection();
  }
}

void ui_set_phone_connected(bool connected) {
  if (connected == s_phone_connected) {
    return;
  }
  s_phone_connected = connected;
  if (s_connection_layer != NULL) {
    show_connection();
  }
}

static void window_load(Window *window) {
  Layer *window_layer = window_get_root_layer(window);
  GRect window_bounds = layer_get_bounds(window_layer);
  // Below the status bar. On round screens the largest part where the edge
  // doesn't cut off the corners, which is below the status bar as well.
  GRect scroll_frame = PBL_IF_ROUND_ELSE(
      grect_inset(window_bounds, GEdgeInsets(window_bounds.size.h / 6, window_bounds.size.w / 8)),
      GRect(0, STATUS_BAR_LAYER_HEIGHT, window_bounds.size.w,
            window_bounds.size.h - STATUS_BAR_LAYER_HEIGHT));
  // Content coordinates are relative to the scroll layer
  s_bounds = GRect(0, 0, scroll_frame.size.w, scroll_frame.size.h);
  GRect content_size =
      GRect(s_bounds.origin.x, s_bounds.origin.y, s_bounds.size.w, s_bounds.size.h * 4);
  s_scroll_layer = scroll_layer_create(scroll_frame);

  layer_add_child(window_layer, scroll_layer_get_layer(s_scroll_layer));

  s_status_bar = status_bar_layer_create();
  status_bar_layer_set_colors(s_status_bar, GColorWhite, GColorBlack);
  layer_add_child(window_layer, status_bar_layer_get_layer(s_status_bar));

  s_cloud_online = gbitmap_create_with_resource(RESOURCE_ID_IMAGE_CLOUD_ONLINE);
  s_cloud_offline = gbitmap_create_with_resource(RESOURCE_ID_IMAGE_CLOUD_OFFLINE);
  GSize cloud = gbitmap_get_bounds(s_cloud_online).size;
  // At the right edge, on round screens right of the centered clock
  int16_t cloud_x =
      PBL_IF_ROUND_ELSE(window_bounds.size.w / 2 + 20, window_bounds.size.w - cloud.w - 4);
  // The last row of the PNGs is blank
  int16_t cloud_y = CLOCK_MIDDLE_Y - (cloud.h - 1) / 2;
  s_connection_layer = bitmap_layer_create(GRect(cloud_x, cloud_y, cloud.w, cloud.h));
  // Draws only the black pixels of the transparent PNGs
  bitmap_layer_set_compositing_mode(s_connection_layer, GCompOpSet);
  show_connection();
  layer_add_child(window_layer, bitmap_layer_get_layer(s_connection_layer));

  scroll_layer_set_shadow_hidden(s_scroll_layer, true);

  GFont smallFont = fonts_get_system_font(FONT_KEY_GOTHIC_18);
  s_output_layer = text_layer_create(content_size);
  for (int i = 0; i < MAX_MESSAGES; i++) {
    messages[i].layer = text_layer_create(content_size);
    text_layer_set_font(messages[i].layer, smallFont);
    text_layer_set_text_alignment(messages[i].layer, GTextAlignmentLeft);
    scroll_layer_add_child(s_scroll_layer, text_layer_get_layer(messages[i].layer));
  }

  scroll_layer_add_child(s_scroll_layer, text_layer_get_layer(s_output_layer));

  // Show the cached note right away, the phone will replace it once it's ready
  if (load_notes()) {
    display_notes();
  } else {
    // Without the phone nothing will come
    display_waiting(s_phone_connected ? "Loading..." : "Offline");
  }
}

static void window_unload(Window *window) {
  // Must run before the lines are freed below
  glance_update();
  for (int i = 0; i < MAX_MESSAGES; i++) {
    text_layer_destroy(messages[i].layer);
    messages[i].layer = NULL;
    free(messages[i].message);
    messages[i].message = NULL;
  }
  text_layer_destroy(s_output_layer);
  scroll_layer_destroy(s_scroll_layer);
  status_bar_layer_destroy(s_status_bar);
  bitmap_layer_destroy(s_connection_layer);
  s_connection_layer = NULL;
  gbitmap_destroy(s_cloud_online);
  gbitmap_destroy(s_cloud_offline);
}

void ui_init(ClickConfigProvider click_config) {
  s_main_window = window_create();
  window_set_click_config_provider(s_main_window, click_config);
  window_set_window_handlers(s_main_window, (WindowHandlers){
                                                .load = window_load,
                                                .unload = window_unload,
                                            });
  window_stack_push(s_main_window, true);
}

void ui_deinit(void) { window_destroy(s_main_window); }
