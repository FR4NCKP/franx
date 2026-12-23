import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type IconName =
  | 'layers' | 'chat' | 'shield' | 'sparkle' | 'image' | 'link' | 'pen' | 'terminal'
  | 'x' | 'check' | 'check-circle' | 'plus' | 'help' | 'sun' | 'moon' | 'trash' | 'send'
  | 'back' | 'arrow-right' | 'expand' | 'external' | 'alert' | 'more' | 'logout' | 'history' | 'download' | 'refresh' | 'upload' | 'file' | 'paperclip'
  | 'book' | 'grid' | 'chevron-down' | 'move' | 'minus' | 'shrink' | 'mem-close' | 'mem-open' | 'ev-close' | 'ev-open' | 'franx' | 'franx-plain';

/** Íconos de trazo del diseño aprobado (24×24, currentColor). Siempre decorativos. */
@Component({
  selector: 'fx-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:inline-flex;flex-shrink:0' },
  template: `
    <svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      [attr.stroke-width]="stroke()" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
      @switch (name()) {
        @case ('layers') { <path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/> }
        @case ('chat') { <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/> }
        @case ('shield') { <path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/> }
        @case ('sparkle') { <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/> }
        @case ('image') { <rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-9 9"/> }
        @case ('link') { <path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/> }
        @case ('pen') { <path d="M4 20h4L19 9l-4-4L4 16z"/> }
        @case ('terminal') { <path d="M4 17l6-6-6-6"/><path d="M12 19h8"/> }
        @case ('x') { <path d="M6 6l12 12M18 6L6 18"/> }
        @case ('check') { <path d="M5 12.5l4.5 4.5L19 7.5"/> }
        @case ('check-circle') { <circle cx="12" cy="12" r="9"/><path d="M8.5 12l2.5 2.5 4.5-5"/> }
        @case ('plus') { <path d="M12 5v14M5 12h14"/> }
        @case ('help') { <circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 0 1 4.9.7c0 1.7-2.4 2.2-2.4 3.6"/><path d="M12 17h.01"/> }
        @case ('sun') { <circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/> }
        @case ('moon') { <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/> }
        @case ('trash') { <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/> }
        @case ('send') { <path d="M12 19V5M5 12l7-7 7 7"/> }
        @case ('back') { <path d="M19 12H5M11 6l-6 6 6 6"/> }
        @case ('arrow-right') { <path d="M5 12h14M13 6l6 6-6 6"/> }
        @case ('expand') { <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/> }
        @case ('external') { <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/> }
        @case ('more') { <circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/> }
        @case ('logout') { <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l-5-5 5-5M5 12h11"/> }
        @case ('history') { <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3.5 4.5v4h4"/><path d="M12 7.5V12l3 2"/> }
        @case ('upload') { <path d="M12 15V4M7 9l5-5 5 5"/><path d="M5 20h14"/> }
        @case ('refresh') { <path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 3.5V8h-4.5"/> }
        @case ('download') { <path d="M12 4v11M7 10l5 5 5-5"/><path d="M5 20h14"/> }
        @case ('file') { <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/> }
        @case ('paperclip') { <path d="M20.5 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.2-8.2a3.3 3.3 0 0 1 4.7 4.7l-8.2 8.2a1.7 1.7 0 0 1-2.4-2.4l7.6-7.6"/> }
        @case ('alert') { <circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16h.01"/> }
        @case ('book') { <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z"/><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3"/><path d="M9 7.5h6"/> }
        @case ('grid') { <rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/> }
        @case ('chevron-down') { <path d="M6 9.5l6 6 6-6"/> }
        @case ('move') { <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M10 13h6M13.5 10.5L16 13l-2.5 2.5"/> }
        @case ('minus') { <path d="M5 12h14"/> }
        @case ('shrink') { <path d="M20 10h-6V4M4 14h6v6M14 10l7-7M10 14l-7 7"/> }
        @case ('mem-close') { <rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/><path d="M16 10l-2 2 2 2"/> }
        @case ('mem-open') { <rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/><path d="M14 10l2 2-2 2"/> }
        @case ('ev-close') { <rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16"/><path d="M8 10l2 2-2 2"/> }
        @case ('ev-open') { <rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16"/><path d="M10 10l-2 2 2 2"/> }
        @case ('franx') { <path d="M8 5.5h8.5M8 5.5v13M8 12h5.5"/><circle cx="17.4" cy="17.2" r="2.6" fill="#2DD4A0" stroke="none"/> }
        @case ('franx-plain') { <path d="M8 5.5h8.5M8 5.5v13M8 12h5.5"/> }
      }
    </svg>
  `,
})
export class Icon {
  readonly name = input.required<IconName>();
  readonly size = input(18);
  readonly stroke = input(2);
}
