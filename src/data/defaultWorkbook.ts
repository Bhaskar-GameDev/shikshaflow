import type { Workbook } from '../types';

/** Builds a blank workbook with the correct sheet structure but zero rows. */
export function createDefaultWorkbook(classLabel = '', fileName = 'Register.xlsx'): Workbook {
  return {
    fileName,
    classLabel,
    isDemo: false,
    sheets: [
      {
        name: 'Attendance',
        columns: ['Roll_No', 'Student_Name', 'Parent_Phone', 'Status', 'Last_Updated'],
        rows: [],
      },
      {
        name: 'MDM_Log',
        columns: ['Date', 'Class', 'Total_Present', 'MDM_Count', 'Status'],
        rows: [],
      },
      {
        name: 'Marks_PMR',
        columns: ['Roll_No', 'Student_Name', 'Maths_UT2', 'Science_UT2', 'English_UT2', 'Max_Marks'],
        rows: [],
      },
      {
        name: 'Daily_Diary',
        columns: ['Date', 'Period', 'Class', 'Topic_Covered', 'Present_Count', 'Teacher_Notes'],
        rows: [],
      },
    ],
  };
}
