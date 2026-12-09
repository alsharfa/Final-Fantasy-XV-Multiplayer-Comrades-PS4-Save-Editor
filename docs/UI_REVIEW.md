# Interface review after v2.0.0

This review covers the desktop HTML structure and CSS, with coordinated JavaScript changes documented in the final validation report. The existing editor pages, file commands, IDs, and save-editing capabilities are retained.

Reviewed sources: [HTML structure](../ui/index.html), [stylesheet](../ui/styles.css), and the [interface controller](../ui/app.mjs). Changes owned by this pass are confined to the HTML, stylesheet, and this note.

## Concrete problems and changes

| Before | User impact | Change |
| --- | --- | --- |
| JavaScript tried to focus the page heading after navigation, but the heading had no `tabindex`. | Keyboard focus could stay in the sidebar after switching pages. | The heading now has `tabindex="-1"`. The main region is named by that heading, and a keyboard-visible “Skip to editor” link reaches it. |
| “Load avatar” did not explain which file was needed; “Save files” could be confused with Apply or overwriting the original. | The two-file workflow was harder to understand. | The toolbar now says **Character file** and **Export saves**. Tooltips name `avatar0.save` and the separate export folder. A short **Open → Apply changes → Export** guide stays beside the toolbar. Dynamic wording is aligned by the JavaScript review. |
| The sidebar Help button used an external-link arrow despite opening an internal page. | The button suggested leaving the application. | It now says **Help & about**, with a question mark. Implementation branding was removed from the navigation; technical provenance remains in About. |
| Several range labels, hints, and statuses were 8–9 px with pale text. | Important constraints and pending-edit states were difficult to read. | Explicit text sizes now have a 10 px floor. Secondary, range, pending, and success text use stronger contrast. Field labels are 11 px, and numeric inputs keep tabular figures. |
| Weapon range notes were hidden entirely below 700 px high. | Users lost the displayed limits precisely in the compact layout. | Range notes stay visible. Compact spacing is reduced around them instead of removing the information. |
| List pages forced `overflow:hidden` while retaining fixed action rows and a minimum table height. | Extra messages or constrained viewports could leave controls outside the reachable region. | Tables keep their own scrolling; the surrounding page can also scroll when its controls cannot fit. Action rows wrap rather than pushing controls out of the viewport. |
| Only the compact weapon page had a sticky Apply row. | Long form content or warnings could put the main actions below the visible area. | Weapon and Chocobo action rows remain visible at the bottom of their scroll area at all heights. Scroll padding helps keep focused fields clear of the action row. |
| Long file detail, status, and error strings had inconsistent overflow behavior. | Long names or paths could compete with toolbar buttons or force horizontal overflow. | File detail and status have bounded flex space and ellipsis; messages wrap long paths and use a capped scroll area. The JavaScript review supplies full-text titles for truncated live values. |
| A selected item hidden by the search filter had no visible explanation; compact CSS hid generic action hints. | Users could edit a selected item that was no longer visible in the table without noticing. | The JavaScript review adds a hidden-selection message. Its dedicated CSS keeps that message visible even in compact mode, on its own row. The `hidden` attribute still reliably removes it when unnecessary. |
| Focus outlines could extend outside clipped table/navigation containers. | A focused region or navigation button could have an incomplete focus ring. | Those containers use inset focus rings. Scrollable table regions receive keyboard focus through the coordinated JavaScript change. |
| Hard minimum CSS dimensions and a non-scrolling sidebar assumed a fixed desktop viewport. | Display scaling or zoom could make navigation and controls unreachable. | The shell follows the available viewport, the navigation has a scrolling fallback, and a narrower-layout fallback wraps the toolbar and reduces form columns. |
| The confirmation dialog had no viewport-height limit. | A long confirmation could place the action buttons below the visible dialog. | The dialog is height-limited and scrollable, with a sticky action area. |
| Styles were largely on one very long line. | Reviewing and maintaining layout rules was unnecessarily difficult. | Declarations are formatted, and the review-specific rules are grouped and commented. |

## Contrast calculations

The following figures use the specified foreground/background colors and the standard sRGB relative-luminance calculation. They are numerical checks of these color pairs, not a claim that the entire application has passed an accessibility audit.

| Text | Background | Previous ratio | Updated ratio |
| --- | --- | ---: | ---: |
| Field ranges | White | 2.47:1 | 5.02:1 |
| Footer status | White | 3.03:1 | 5.02:1 |
| Help text on the page | `#f4f6fa` | 2.96:1 | 5.02:1 |
| Pending-change badge | `#fff1d1` | 3.83:1 | 5.57:1 |
| Success badge | `#e7f4ef` | 3.50:1 | 5.49:1 |

Disabled controls remain visually distinct. During an operation, their cursor indicates progress. Forced-colors rules add explicit outlines/borders to selected and focused controls.

## Responsive behavior

These are source-level layout decisions, not screenshot-verified results:

- **1160 × 780:** retains the full sidebar, toolbar shortcut hints, and regular spacing.
- **1060 × 780:** reduces toolbar spacing and hides the decorative shortcut text; accessible shortcut metadata and tooltips remain.
- **1000 × 700 and 960 × 640:** uses the narrower sidebar and compact spacing, retains range labels, and keeps the weapon/Chocobo action row visible while allowing the content to scroll if necessary.
- **Below 900 CSS pixels wide:** provides a fallback for scaling/zoom, with a wrapped toolbar and fewer form columns. This does not change the native window’s configured minimum size.
- **Long messages:** wrap long path segments and use a capped scroll region, preserving space for the editor.

## Verification performed

- Preserved every one of the 23 existing HTML IDs used by the application.
- Checked that IDs are unique, the heading is focusable, the main region has a heading label, and all three toolbar shortcuts have accessible metadata.
- Parsed the updated stylesheet with jsdom’s CSS parser without errors.
- Checked CSS delimiter balance and confirmed there are no remaining explicit 8 px or 9 px font declarations.
- Calculated the contrast examples above from the actual CSS colors.

Functional behavior tests belong to the JavaScript/Rust validation results. This review did **not** run a browser, capture a screenshot, execute the Windows GUI, or perform a console/game round trip. The earlier host restriction that blocked native browser startup was not retried or worked around.

## Remaining Windows checks

On a Windows machine with WebView2, verify the four target window sizes and 125–200% display scaling, the skip-link and keyboard shortcuts, focused read-only table scrolling, and long filenames/error messages. Check that Apply and Export remain reachable with a confirmation open or a search-filter warning visible. These checks should be recorded separately from the source and DOM evidence above.
