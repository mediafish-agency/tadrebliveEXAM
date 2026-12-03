// Copied from ECMS Pro apps/web/src/app/shared/site-editor/markdown-preview.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TuiIcon } from '@taiga-ui/core';
import { parseMarkdownLite, type MdBlock, type MdInline } from './markdown-lite';

const CALLOUT_ICON: Record<string, string> = { info: '@tui.info', tip: '@tui.lightbulb', warning: '@tui.triangle-alert' };

/**
 * A Markdown text drawn as the editor reads it (markdown-lite.ts): headings, paragraphs, lists, quotes and callouts,
 * code, rules, library images and links — every node through Angular bindings, never an HTML string. Links are shown
 * but not followed (their target is the title). Used by the post editor while the API has no post preview.
 */
@Component({
  selector: 'ecms-markdown-preview',
  imports: [NgTemplateOutlet, TuiIcon],
  template: `
    <ng-container [ngTemplateOutlet]="blocksT" [ngTemplateOutletContext]="{ $implicit: blocks() }" />

    <ng-template #blocksT let-list>
      @for (b of asBlocks(list); track $index) {
        @switch (b.t) {
          @case ('h') {
            @if (b.level === 2) { <h2><ng-container [ngTemplateOutlet]="inl" [ngTemplateOutletContext]="{ $implicit: b.children }" /></h2> }
            @else if (b.level === 3) { <h3><ng-container [ngTemplateOutlet]="inl" [ngTemplateOutletContext]="{ $implicit: b.children }" /></h3> }
            @else { <h4><ng-container [ngTemplateOutlet]="inl" [ngTemplateOutletContext]="{ $implicit: b.children }" /></h4> }
          }
          @case ('p') { <p><ng-container [ngTemplateOutlet]="inl" [ngTemplateOutletContext]="{ $implicit: b.children }" /></p> }
          @case ('ul') {
            <ul>@for (item of b.items; track $index) { <li><ng-container [ngTemplateOutlet]="inl" [ngTemplateOutletContext]="{ $implicit: item }" /></li> }</ul>
          }
          @case ('ol') {
            <ol [attr.start]="b.start">@for (item of b.items; track $index) { <li><ng-container [ngTemplateOutlet]="inl" [ngTemplateOutletContext]="{ $implicit: item }" /></li> }</ol>
          }
          @case ('quote') {
            @if (b.callout) {
              <aside class="callout" [attr.data-kind]="b.callout">
                <tui-icon [icon]="calloutIcon(b.callout)" />
                <div><ng-container [ngTemplateOutlet]="blocksT" [ngTemplateOutletContext]="{ $implicit: b.blocks }" /></div>
              </aside>
            } @else {
              <blockquote><ng-container [ngTemplateOutlet]="blocksT" [ngTemplateOutletContext]="{ $implicit: b.blocks }" /></blockquote>
            }
          }
          @case ('code') { <pre dir="ltr"><code>{{ b.text }}</code></pre> }
          @case ('hr') { <hr /> }
        }
      }
    </ng-template>

    <ng-template #inl let-nodes>
      @for (n of asInline(nodes); track $index) {
        @switch (n.t) {
          @case ('text') {{{ n.text }}}
          @case ('strong') { <strong><ng-container [ngTemplateOutlet]="inl" [ngTemplateOutletContext]="{ $implicit: n.children }" /></strong> }
          @case ('em') { <em><ng-container [ngTemplateOutlet]="inl" [ngTemplateOutletContext]="{ $implicit: n.children }" /></em> }
          @case ('code') { <code dir="auto">{{ n.text }}</code> }
          @case ('link') { <span class="link" [attr.title]="n.href"><ng-container [ngTemplateOutlet]="inl" [ngTemplateOutletContext]="{ $implicit: n.children }" /></span> }
          @case ('img') { <img [src]="n.src" [alt]="n.alt" loading="lazy" decoding="async" /> }
        }
      }
    </ng-template>
  `,
  styles: `
    :host { display: block; font: 400 16px/1.8 var(--ecms-font); color: var(--ecms-text); overflow-wrap: anywhere; }
    h2 { margin: 1.6em 0 .5em; font-size: 1.45em; line-height: 1.35; font-weight: 700; }
    h3 { margin: 1.4em 0 .4em; font-size: 1.2em; line-height: 1.4; font-weight: 700; }
    h4 { margin: 1.2em 0 .4em; font-size: 1.05em; font-weight: 700; }
    p { margin: 0 0 1em; }
    ul, ol { margin: 0 0 1em; padding-inline-start: 1.5em; }
    li { margin-block-end: .3em; }
    blockquote { margin: 0 0 1em; padding-inline-start: 1em; border-inline-start: 3px solid var(--ecms-border-strong); color: var(--ecms-text-2); }
    .callout { display: flex; gap: .6em; margin: 0 0 1em; padding: .8em 1em; border-radius: var(--ecms-radius-m); background: var(--ecms-info-bg); }
    .callout[data-kind='tip'] { background: var(--ecms-ok-bg); }
    .callout[data-kind='warning'] { background: var(--ecms-warn-bg); }
    .callout tui-icon { flex: none; font-size: 20px; margin-block-start: .2em; color: var(--ecms-info); }
    .callout[data-kind='tip'] tui-icon { color: var(--ecms-ok); }
    .callout[data-kind='warning'] tui-icon { color: var(--ecms-warn); }
    .callout > div > :last-child, blockquote > :last-child { margin-block-end: 0; }
    pre { margin: 0 0 1em; padding: .8em 1em; border-radius: var(--ecms-radius-s); background: var(--ecms-surface-2); overflow: auto; font-size: .85em; text-align: start; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .9em; padding: .1em .3em; border-radius: 4px; background: var(--ecms-surface-2); }
    pre code { padding: 0; background: none; }
    hr { margin: 1.6em 0; border: 0; border-block-start: 1px solid var(--ecms-border); }
    img { display: block; max-inline-size: 100%; block-size: auto; margin: .4em 0 1em; border-radius: var(--ecms-radius-m); }
    .link { color: var(--ecms-info); text-decoration: underline; text-underline-offset: 3px; cursor: help; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MarkdownPreview {
  readonly markdown = input('');
  protected readonly blocks = computed(() => parseMarkdownLite(this.markdown()));
  protected readonly asBlocks = (v: unknown) => v as MdBlock[];
  protected readonly asInline = (v: unknown) => v as MdInline[];
  protected readonly calloutIcon = (kind: string) => CALLOUT_ICON[kind] ?? CALLOUT_ICON['info']!;
}
