// Copied from ECMS Pro apps/web/src/app/shared/site-editor/label-for.spec.ts (commit 22554e87), unchanged.
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { linkLabel } from './label-for';

/** The few DOM members linkLabel touches (the specs run without a DOM). */
function textfield(opts: { controlId?: string; labelFor?: string; inTextfield?: boolean; control?: boolean } = {}) {
  const ids = new Map<string, unknown>();
  const control = opts.control === false ? null : { id: opts.controlId ?? '' };
  if (control?.id) ids.set(control.id, control);
  const box = { querySelector: () => control };
  const label = {
    htmlFor: opts.labelFor ?? '',
    ownerDocument: { getElementById: (id: string) => ids.get(id) ?? null },
    closest: (sel: string) => (sel === 'tui-textfield' && opts.inTextfield !== false ? box : null),
  };
  return { label: label as unknown as HTMLLabelElement, control };
}

describe('linkLabel (Taiga labels name their textfield control)', () => {
  it('points the label at the control by its id', () => {
    const t = textfield({ controlId: 'tui_abc' });
    linkLabel(t.label);
    expect(t.label.htmlFor).toBe('tui_abc');
  });

  it('gives a control without an id one first', () => {
    const t = textfield();
    linkLabel(t.label);
    expect(t.control!.id).toMatch(/^ecms-field-\d+$/);
    expect(t.label.htmlFor).toBe(t.control!.id);
  });

  it('keeps a for that already names an element', () => {
    const t = textfield({ controlId: 'own', labelFor: 'own' });
    linkLabel(t.label);
    expect(t.label.htmlFor).toBe('own');
  });

  it('replaces a for that names nothing (resolved before the control had an id)', () => {
    const t = textfield({ controlId: 'tui_x', labelFor: 'gone' });
    linkLabel(t.label);
    expect(t.label.htmlFor).toBe('tui_x');
  });

  it('leaves a label outside a textfield, or a textfield without a control, alone', () => {
    const outside = textfield({ inTextfield: false, controlId: 'c1' });
    linkLabel(outside.label);
    expect(outside.label.htmlFor).toBe('');
    const empty = textfield({ control: false });
    linkLabel(empty.label);
    expect(empty.label.htmlFor).toBe('');
  });
});
