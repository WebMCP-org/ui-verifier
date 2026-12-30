import type { Finding } from "../policy/report.ts";

/** Only these comparisons leave the preview. The draft and selection stay local. */
export interface EditorTrace {
  ready?: boolean;
  changed?: boolean;
  sameEditor?: boolean;
  focused?: boolean;
  sameDraft?: boolean;
  sameSelection?: boolean;
}

function selectionOffset(root: HTMLElement, node: Node | null, offset: number) {
  if (!node || !root.contains(node)) return;
  const range = root.ownerDocument.createRange();
  range.selectNodeContents(root);
  range.setEnd(node, offset);
  return range.toString().length;
}

function snapshot(editor: HTMLElement) {
  if (!editor.isConnected) return;
  if (editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement) {
    if (editor.type === "password" || editor.disabled || editor.readOnly) return;
    const { selectionStart, selectionEnd, selectionDirection } = editor;
    if (selectionStart === null || selectionEnd === null) return;
    return {
      text: editor.value,
      selection: [selectionStart, selectionEnd, selectionDirection].join("/"),
    };
  }
  if (!editor.isContentEditable) return;
  const selection = editor.ownerDocument.getSelection();
  if (!selection || selection.rangeCount !== 1) return;
  const anchor = selectionOffset(editor, selection.anchorNode, selection.anchorOffset);
  const focus = selectionOffset(editor, selection.focusNode, selection.focusOffset);
  if (anchor === undefined || focus === undefined) return;
  return { text: editor.textContent, selection: anchor + "/" + focus };
}

/** Capture a focused nonempty edit, then look up the control again after
 * an independently confirmed background change. Never return the text. */
export function trackEditor(find: () => HTMLElement | null) {
  const original = find();
  const before = original?.matches(":focus") ? snapshot(original) : undefined;
  return (changed?: boolean): EditorTrace => {
    if (!original || !before?.text) return { ready: false, changed };
    const current = find();
    const base = { ready: true, changed };
    if (!current && original.isConnected) return base;
    if (current !== original || !current.isConnected) return { ...base, sameEditor: false };
    const focused = current.matches(":focus");
    const after = snapshot(current);
    return {
      ...base,
      sameEditor: true,
      focused,
      sameDraft: after && after.text === before.text,
      sameSelection: after && after.selection === before.selection,
    };
  };
}

export const editorContract = { id: "screen/retained-edit", version: "1.0.0" } as const;

export function checkEditor(
  subject: string,
  trace: EditorTrace,
  method: "bounded" | "browser" = "bounded",
): Finding {
  const base = {
    ruleId: "ST09",
    contract: editorContract,
    subject,
    scope: "active editor identity, focus, text and selection at two checkpoints",
    method,
    steps: [
      "Focus a nonempty draft and select text",
      subject,
      "Inspect the editor before moving focus",
    ],
  };
  const unknown = (reason: string): Finding => ({
    ...base,
    outcome: "unknown",
    summary: "Could not verify the active edit.",
    reason,
  });
  if (trace.ready !== true)
    return unknown(
      "Start with one focused text control or editable region and an observable selection.",
    );
  if (trace.changed !== true)
    return unknown("Confirm the background change took effect outside the editor.");
  const differences = [
    ["sameEditor", "The active editor was replaced or removed."],
    ["focused", "The editor lost focus."],
    ["sameDraft", "The draft changed."],
    ["sameSelection", "The text selection changed."],
  ] as const;
  for (const [key, summary] of differences) {
    if (trace[key] === false)
      return {
        ...base,
        outcome: "fail",
        summary,
        expected: "The same focused control keeps its draft and selection.",
        observed: summary,
        witness: { changed: key },
      };
    if (trace[key] !== true)
      return unknown("Read the same editable control and its selection again after the change.");
  }
  return {
    ...base,
    outcome: "pass",
    summary: "The same editor kept focus, draft and selection.",
  };
}
