// Writing text to the clipboard from a press on a button, in the main window or a window opened from it (`doc`, the
// button's document, since the Clipboard API and the older copy both act on the focused document)

/** Whether the text was copied: through the Clipboard API, or, when that refuses (a browser that asks for permission
 * first, such as Chromium without it, which rejects writeText with NotAllowedError), through a field's selection */
export async function copyText(text: string, doc: Document = document): Promise<boolean> {
  try {
    await (doc.defaultView ?? window).navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyThroughField(text, doc);
  }
}

/** The older copy of a field's selection, which a press on a button is allowed to do */
function copyThroughField(text: string, doc: Document): boolean {
  const field = doc.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  doc.body.append(field);
  field.select();
  try {
    return doc.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
  }
}
