// What today's pages and the new pages both know about printers: the preset list,
// how temperatures show in the sidebar, the nozzle heaters and what is printing. The
// very same file, public/js/printer-info.js; in a browser it puts itself on
// globalThis.PrinterInfo.
import '../../public/js/printer-info.js';

export const PrinterInfo = globalThis.PrinterInfo;
