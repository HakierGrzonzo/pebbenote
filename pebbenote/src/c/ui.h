#pragma once

#include <pebble.h>

// Creates the main window and pushes it. click_config is installed on it.
void ui_init(ClickConfigProvider click_config);
void ui_deinit(void);

// Shows a centered status/dictation string in place of the note
void display_text(char *text);
// Shows directions for signing in via the phone app's settings
void display_sign_in(void);
// Shows directions for allowing network access in the phone app
void display_permission_required(void);
// Lays out and shows the cached note lines
void display_notes(void);
// Redraws the note and scrolls so the selected line is in view
void scroll_to_selected_note(void);
// Shows or hides the banner telling that dictated actions are still being applied
void ui_set_processing(bool processing);
