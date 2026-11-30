import { DEFAULT_BASE } from "./env";

export { DEFAULT_BASE };
const STORAGE_KEY = "backendUrl";

export function getBaseUrl(): string {
  const stored = localStorage.getItem(STORAGE_KEY);
  return (stored || DEFAULT_BASE).replace(/\/+$/, "");
}

export function setBaseUrl(url: string) {
  if (url) {
    localStorage.setItem(STORAGE_KEY, url);
  } else {
    localStorage.removeItem(STORAGE_KEY);
  }
}

export function isValidUrl(url: string) {
  return /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)([:/]|$))\S*$/.test(
    url,
  );
}

export type ConfigNote = {
  note_id: string;
  title: string;
  is_default: boolean;
  // null when the link could not be made
  share_url: string | null;
  share_expires_at: string | null;
};

export type ConfigResult = {
  backendUrl: string;
  newNotes: string[];
  // existing notes to delete
  deletedIds: string[];
  // an existing note id, "new:<index>" for a pending note, or null for no change
  defaultId: string | null;
};

// Safe to embed inside an inline <script>
function jsonForScript(value: unknown) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function buildConfigPage(
  current: string,
  notes: ConfigNote[] | null,
  signInUrl: string | null,
) {
  return `<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>pebbenote</title>
<style>
  body { font-family: sans-serif; margin: 16px; background: #333; color: #fff; color-scheme: dark; }
  a { color: #8ab4f8; }
  input[type=url], input[type=text] { width: 100%; box-sizing: border-box; padding: 8px; font-size: 16px; background: #444; color: #fff; border: 1px solid #666; }
  button { margin-top: 12px; padding: 10px 16px; font-size: 16px; }
  label { display: block; padding: 6px 0; }
  .row { display: flex; align-items: center; gap: 8px; }
  .row label { flex: 1; }
  .row button { margin-top: 0; padding: 4px 10px; font-size: 14px; }
  .share { margin: 0 0 12px; }
  .share button { margin: 8px 12px 0 0; padding: 4px 10px; font-size: 14px; }
  .share p { margin: 8px 0 0; font-size: 14px; color: #ccc; }
  .deleted label { text-decoration: line-through; color: #999; }
</style>
</head>
<body>
<div id="signin"></div>
<h2>Backend URL</h2>
<input id="url" type="url" placeholder="${DEFAULT_BASE}" value="${current.replace(/"/g, "&quot;")}">
<h2>Notes</h2>
<div id="notes"></div>
<input id="newText" type="text" placeholder="New note">
<button id="add">Add note</button>
<br>
<button id="save">Save</button>
<button id="reset">Reset URL to default</button>
<script>
  var returnTo = new URLSearchParams(location.search).get("return_to") || "pebblejs://close#";
  var notes = ${jsonForScript(notes)};
  var signInUrl = ${jsonForScript(signInUrl)};
  if (signInUrl) {
    var a = document.createElement("a");
    a.href = signInUrl;
    a.target = "_blank";
    a.textContent = "Sign in to pebbenote";
    var box = document.getElementById("signin");
    box.appendChild(a);
    box.appendChild(document.createTextNode(" - then close this page; the watch signs in automatically."));
  }
  var pending = [];
  var deleted = [];
  // The note whose link is shown
  var sharedId = null;
  var defaultId = null;
  var initialDefault = null;
  (notes || []).forEach(function (n) { if (n.is_default) { defaultId = initialDefault = n.note_id; } });

  function label(text, suffix) {
    var first = (text.split("\\n")[0] || "").trim() || "(empty)";
    return (first.length > 40 ? first.slice(0, 40) + "…" : first) + suffix;
  }
  // The page is a data: url, where navigator.clipboard may be missing
  function shareBox(note) {
    var box = document.createElement("div");
    box.className = "share";
    var input = document.createElement("input");
    input.type = "text";
    input.readOnly = true;
    input.value = note.share_url;
    function select() {
      input.focus();
      input.setSelectionRange(0, input.value.length);
    }
    input.onclick = select;
    var copy = document.createElement("button");
    copy.textContent = "Copy";
    copy.onclick = function () {
      select();
      var copied = false;
      try { copied = document.execCommand("copy"); } catch (e) {}
      // The link stays selected to copy it by hand
      copy.textContent = copied ? "Copied" : "Copy the selected link";
    };
    var open = document.createElement("a");
    open.href = note.share_url;
    open.target = "_blank";
    open.rel = "noreferrer";
    open.textContent = "Open";
    var info = document.createElement("p");
    info.textContent = "Anyone with this link can view the note until " +
      new Date(note.share_expires_at).toLocaleString() + ".";
    [input, copy, open, info].forEach(function (e) { box.appendChild(e); });
    return { element: box, select: select };
  }
  function render() {
    var box = document.getElementById("notes");
    box.textContent = "";
    if (notes === null) {
      box.textContent = signInUrl ? "Sign in to see notes." : "Backend unreachable - notes unavailable.";
      return;
    }
    var rows = notes.map(function (n) { return { id: n.note_id, text: label(n.title, ""), note: n }; })
      .concat(pending.map(function (t, i) { return { id: "new:" + i, text: label(t, " (new)") }; }));
    rows.forEach(function (r) {
      var isDeleted = deleted.indexOf(r.id) >= 0;
      var row = document.createElement("div");
      row.className = isDeleted ? "row deleted" : "row";
      var l = document.createElement("label");
      var radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "default";
      radio.checked = r.id === defaultId;
      radio.disabled = isDeleted;
      radio.onchange = function () { defaultId = r.id; render(); };
      l.appendChild(radio);
      l.appendChild(document.createTextNode(" " + r.text + (r.id === defaultId ? " - default" : "")));
      row.appendChild(l);
      var canShare = r.note && r.note.share_url && !isDeleted;
      if (canShare) {
        var share = document.createElement("button");
        share.textContent = "Share";
        share.onclick = function () {
          sharedId = sharedId === r.id ? null : r.id;
          render();
        };
        row.appendChild(share);
      }
      if (r.id.indexOf("new:") !== 0) {
        var del = document.createElement("button");
        del.textContent = isDeleted ? "Undo" : "Delete";
        del.onclick = function () {
          if (isDeleted) {
            deleted.splice(deleted.indexOf(r.id), 1);
          } else {
            deleted.push(r.id);
            // The backend picks the next default when the default is deleted
            if (defaultId === r.id) defaultId = null;
          }
          render();
        };
        row.appendChild(del);
      }
      box.appendChild(row);
      if (canShare && sharedId === r.id) {
        var shared = shareBox(r.note);
        box.appendChild(shared.element);
        shared.select();
      }
    });
  }
  function done(url) {
    var result = {
      backendUrl: url,
      newNotes: pending,
      deletedIds: deleted,
      defaultId: defaultId !== initialDefault ? defaultId : null
    };
    location.href = returnTo + encodeURIComponent(JSON.stringify(result));
  }
  document.getElementById("add").onclick = function () {
    var input = document.getElementById("newText");
    var text = input.value.trim();
    if (!text) return;
    pending.push(text);
    input.value = "";
    render();
  };
  document.getElementById("save").onclick = function () {
    done(document.getElementById("url").value.trim());
  };
  document.getElementById("reset").onclick = function () { done(""); };
  render();
</script>
</body>
</html>`;
}

export function configPageUrl(
  notes: ConfigNote[] | null,
  signInUrl: string | null,
) {
  const stored = localStorage.getItem(STORAGE_KEY) || "";
  return (
    "data:text/html;charset=utf-8," +
    encodeURIComponent(buildConfigPage(stored, notes, signInUrl))
  );
}
