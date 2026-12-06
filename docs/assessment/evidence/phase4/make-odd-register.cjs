// Makes a register with unusual column titles for the import-mapping check.
const XLSX = require('/home/user/shikshaflow/node_modules/xlsx');
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
  ['Sr', 'Pupil', 'Guardian Mobile', 'Village'],
  [1, 'Asha Kumari', '9848012345', 'Rampur'],
  [2, 'Bharat Singh', '9848012346', 'Rampur'],
  [3, 'Chitra Devi', '9848012347', 'Sonpur'],
]), 'Class list');
XLSX.writeFile(book, process.argv[2]);
