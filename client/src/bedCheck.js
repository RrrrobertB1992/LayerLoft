// The printer-fit rules (#59), shared with today's pages and the server: the very same
// file, public/js/bed-check.js, so the model page, the "Fits on" filter and smart
// collections always decide alike. In a browser it puts itself on globalThis.BedCheck.
import '../../public/js/bed-check.js';

export const BedCheck = globalThis.BedCheck;
