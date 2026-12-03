// Copied from ECMS Pro apps/web/src/app/shared/site-editor/label-for.ts (commit 22554e87), unchanged.
import { Directive, ElementRef, afterNextRender, inject } from '@angular/core';

let seq = 0;

/**
 * Names a Taiga textfield's control after its label, for screen readers. Taiga's `tuiLabel` resolves its `for` before
 * the textfield's control has an id, so `<tui-textfield><label tuiLabel>…</label><input tuiInput /></tui-textfield>`
 * leaves the control without an accessible name (Chrome computes none; the W3 review found the same). Once the
 * textfield has rendered, the label is pointed at the control by id (the control gets one when it has none); Taiga
 * keeps a `for` that is already set. Labels outside a textfield (a switch wrapped in its label) are left alone.
 * Every W2 template that uses `tuiLabel` imports this next to TuiLabel.
 */
@Directive({ selector: 'label[tuiLabel]' })
export class LabelFor {
  constructor() {
    const label = inject<ElementRef<HTMLLabelElement>>(ElementRef).nativeElement;
    afterNextRender(() => linkLabel(label));
  }
}

/** Point `label` at the control of its textfield (pure DOM; label-for.spec.ts). */
export function linkLabel(label: HTMLLabelElement): void {
  const doc = label.ownerDocument;
  if (label.htmlFor && doc.getElementById(label.htmlFor)) return;
  const box = label.closest('tui-textfield');
  const control = box?.querySelector<HTMLElement>('input:not([type=hidden]), textarea, select');
  if (!control) return;
  if (!control.id) control.id = `ecms-field-${++seq}`;
  label.htmlFor = control.id;
}
