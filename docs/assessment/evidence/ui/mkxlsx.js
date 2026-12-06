const XLSX = require('/home/user/shikshaflow/node_modules/xlsx');
function mk(path, sheets) { const wb = XLSX.utils.book_new(); for (const [n, aoa] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), n); XLSX.writeFile(wb, path); }
mk(__dirname+'/files/Class_7C_Register.xlsx', {
  Attendance: [['Roll_No','Student_Name','Parent_Phone','Status'], ['1','Asha Kiran','9876500001',''], ['2','Bala Murali','9876500002',''], ['3','=HYPERLINK("http://x.test","click")','98765','']],
  MDM_Log: [['Date','Class','Total_Present','MDM_Count'], ['2026-12-01','7C',3,3]],
  Marks: [['Roll_No','Student_Name','Maths_UT1','Max_Marks'], ['1','Asha Kiran',15,20]],
});
mk(__dirname+'/files/register.xlsx', { Sheet1: [['Name','Phone'], ['Zed One','9000000000']] });
mk(__dirname+'/files/Class_6A_backup.xlsx', { Attendance: [['Roll_No','Student_Name','Parent_Phone','Status'], ['1','Only Kid','9000011111','']] });
console.log('ok');
