const XLSX = require('/home/user/shikshaflow/node_modules/xlsx');
const ws = { '!ref': 'A1:A3', A1: { t: 's', v: 'Date' }, A2: { t: 'n', v: 46361, z: 'dd-mm-yyyy' }, A3: { t: 'n', v: 45000, z: 'dd/mm/yyyy' } };
const b = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(b, ws, 'S');
const book = XLSX.read(XLSX.write(b, { type: 'array', bookType: 'xlsx' }), { type: 'array', cellDates: true });
const rows = XLSX.utils.sheet_to_json(book.Sheets.S, { header: 1, raw: true });
console.log(process.env.TZ, rows.slice(1).map(([d]) => d.toString()));
