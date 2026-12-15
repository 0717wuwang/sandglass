import { EditorView } from '@codemirror/view';
import { act, screen } from '@testing-library/react';

export function noteBody() {
  return EditorView.findFromDOM(screen.getByRole('textbox', { name: '笔记正文' }))!;
}

export function writeNote(text: string, position = text.length) {
  const view = noteBody();
  act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text },
    selection: { anchor: position }, userEvent: 'input.type' }));
}

export async function writingField(name: string) {
  const [field] = await screen.findAllByRole('textbox', { name }, { timeout: 3000 });
  const view = EditorView.findFromDOM(field)!;
  return {
    get text() { return view.state.doc.toString(); },
    write(text: string) {
      act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }));
    },
  };
}
