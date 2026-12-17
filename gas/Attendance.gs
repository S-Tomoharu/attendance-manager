// =============================================
// Attendance.gs - 出欠記録の読み書き
// =============================================

const STATUS = {
  PRESENT:  '出席',
  ABSENT:   '欠席',
  EXCUSED:  '公欠・出校停止',
  LEAVE:    '休学',
};

// クラス名からシート名を生成
function attendanceSheetName(className) {
  return 'attendance_' + className;
}

// クラスの出欠シートを取得（なければ作成）
function getOrCreateAttendanceSheet(ss, className) {
  const name = attendanceSheetName(className);
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    // 1行目: ヘッダー（A1=番号, B1=名前, 以降は授業コマ）
    sheet.getRange(1, 1).setValue('番号');
    sheet.getRange(1, 2).setValue('名前');
    sheet.getRange(1, 1, 1, 2)
      .setBackground('#4A90D9').setFontColor('#FFFFFF').setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.setFrozenColumns(2);

    // 生徒データを初期化
    const studentsSheet = ss.getSheetByName('students');
    if (studentsSheet) {
      const data = studentsSheet.getDataRange().getValues();
      const students = data.slice(1)
        .filter(row => row[0] === className && row[1] !== '')
        .sort((a, b) => Number(a[1]) - Number(b[1]));
      if (students.length > 0) {
        const rows = students.map(s => [s[1], s[2]]);
        sheet.getRange(2, 1, rows.length, 2).setValues(rows);
      }
    }
  }
  return sheet;
}

// 授業コマのカラムキー
function lessonKey(date, period) {
  return date + '_' + period;
}

// カラムキーからヘッダー表示用テキスト
function lessonHeader(date, period) {
  return date + '\n' + period + '限';
}

// シートのヘッダー行からコマ→列番号のマップを取得
function getLessonColMap(sheet) {
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const map = {};
  headers.forEach((h, i) => {
    if (i >= 2) map[h] = i + 1; // 1-indexed
  });
  return map;
}

// 生徒番号→行番号のマップを取得
function getStudentRowMap(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return {};
  const numbers = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  const map = {};
  numbers.forEach((row, i) => {
    if (row[0] !== '') map[String(row[0])] = i + 2; // 1-indexed
  });
  return map;
}

// カレンダー用：そのクラスの出欠シートに列がある日（'yyyy-MM-dd'）の一覧
// ヘッダー（1行目）だけを読む
function getLessonDates(params) {
  const ss = getActiveSpreadsheet();
  const sheet = ss.getSheetByName(attendanceSheetName(params.className));
  if (!sheet) return { dates: [], lessons: {} };
  const lastCol = sheet.getLastColumn();
  if (lastCol < 3) return { dates: [], lessons: {} };
  const headers = sheet.getRange(1, 3, 1, lastCol - 2).getValues()[0];
  const seen = {};
  const lessons = {};   // 日付 → その日の列の番号（小さい順）
  headers.forEach(h => {
    const parts = String(h).split('_');
    const d = parts[0];
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
      seen[d] = true;
      const n = Number(parts[1]);
      if (n > 0) {
        if (!lessons[d]) lessons[d] = [];
        if (lessons[d].indexOf(n) < 0) lessons[d].push(n);
      }
    }
  });
  Object.keys(lessons).forEach(d => lessons[d].sort((a, b) => a - b));
  return { dates: Object.keys(seen).sort(), lessons: lessons };
}

// 出欠保存（全員分）
function saveAttendance(data) {
  const ss = getActiveSpreadsheet();
  const { date, period, className, records } = data;
  const sheet = getOrCreateAttendanceSheet(ss, className);

  const key = lessonKey(date, period);
  let colMap = getLessonColMap(sheet);

  // コマ列がなければ追加
  if (!colMap[key]) {
    const newCol = sheet.getLastColumn() + 1;
    sheet.getRange(1, newCol).setValue(key);
    sheet.getRange(1, newCol)
      .setBackground('#4A90D9').setFontColor('#FFFFFF').setFontWeight('bold')
      .setWrap(true);
    sheet.setColumnWidth(newCol, 70);
    colMap[key] = newCol;
  }

  const col = colMap[key];
  const rowMap = getStudentRowMap(sheet);

  // 全員分の出欠を書き込む
  records.forEach(r => {
    const row = rowMap[String(r.number)];
    if (row) {
      sheet.getRange(row, col).setValue(r.status);
    }
  });

  // 列を日付順にソート
  sortAttendanceColumns(sheet);

  return { success: true, savedCount: records.length };
}

// ヘッダー列を日付順にソート
function sortAttendanceColumns(sheet) {
  const lastCol = sheet.getLastColumn();
  const lastRow = sheet.getLastRow();
  if (lastCol <= 2 || lastRow < 1) return;

  // 3列目以降のデータを取得
  const numCols = lastCol - 2;
  const allData = sheet.getRange(1, 3, lastRow, numCols).getValues();

  // 列インデックスをヘッダー（キー）でソート
  const colIndices = Array.from({ length: numCols }, (_, i) => i);
  colIndices.sort((a, b) => String(allData[0][a]).localeCompare(String(allData[0][b])));

  // すでに順番通りなら何もしない
  const isSorted = colIndices.every((v, i) => v === i);
  if (isSorted) return;

  // ソート後のデータを作成
  const sorted = allData.map(row => colIndices.map(i => row[i]));
  sheet.getRange(1, 3, lastRow, numCols).setValues(sorted);

  // ヘッダーの書式を再設定
  sheet.getRange(1, 3, 1, numCols)
    .setBackground('#4A90D9').setFontColor('#FFFFFF').setFontWeight('bold').setWrap(true);
}

// 出欠読み込み（座席マップ用：特定日・時限）
function getAttendance(params) {
  const ss = getActiveSpreadsheet();
  const { date, period, className } = params;
  const sheetName = attendanceSheetName(className);
  const sheet = ss.getSheetByName(sheetName);
  // noColumn: その日・そのコマの列がない（授業の記録がない）
  if (!sheet) return { records: [], noColumn: true };

  const key = lessonKey(date, period);
  const colMap = getLessonColMap(sheet);
  const col = colMap[key];
  if (!col) return { records: [], noColumn: true };

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { records: [], noColumn: false };

  const data = sheet.getRange(2, 1, lastRow - 1, col).getValues();
  const records = data
    .filter(row => row[0] !== '')
    .map(row => ({
      date,
      period,
      className,
      number: String(row[0]),
      name:   row[1],
      status: row[col - 1] || STATUS.PRESENT,
    }));

  return { records, noColumn: false };
}

// 履歴マトリクス用：期間内の全出欠データ取得
function getAttendanceMatrix(params) {
  const ss = getActiveSpreadsheet();
  const { className, startDate, endDate } = params;
  const sheetName = attendanceSheetName(className);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return { lessons: [], students: [], matrix: {} };

  const lastCol = sheet.getLastColumn();
  const lastRow = sheet.getLastRow();
  if (lastCol < 3 || lastRow < 2) return { lessons: [], students: [], matrix: {} };

  // ヘッダーからコマ一覧を取得
  const headers = sheet.getRange(1, 3, 1, lastCol - 2).getValues()[0];
  const lessons = headers
    .map((h, i) => ({ key: h, col: i + 3 }))
    .filter(l => {
      const d = l.key.split('_')[0];
      return d >= startDate && d <= endDate;
    });

  // 生徒データ取得
  const studentData = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
  const students = studentData.filter(r => r[0] !== '').map(r => ({
    number: String(r[0]),
    name:   r[1],
  }));

  // 出欠データ取得
  const matrix = {};
  if (lessons.length > 0) {
    const cols = lessons.map(l => l.col);
    students.forEach((s, si) => {
      matrix[s.number] = {};
      lessons.forEach((l, li) => {
        const val = sheet.getRange(si + 2, l.col).getValue();
        // 空欄は「対象外」（休学・退学・在籍前）として、空欄のまま返す
        matrix[s.number][l.key] = val || '';
      });
    });
  }

  return { lessons: lessons.map(l => l.key), students, matrix };
}

// 単一セルの出欠を更新
function updateAttendanceCell(data) {
  const ss = getActiveSpreadsheet();
  const { date, period, className, number, status } = data;
  const sheet = ss.getSheetByName(attendanceSheetName(className));
  if (!sheet) return { error: 'シートが見つかりません' };

  const key = lessonKey(date, period);
  const colMap = getLessonColMap(sheet);
  const col = colMap[key];
  if (!col) return { error: 'コマが見つかりません' };

  const rowMap = getStudentRowMap(sheet);
  const row = rowMap[String(number)];
  if (!row) return { error: '生徒が見つかりません' };

  sheet.getRange(row, col).setValue(status);
  return { success: true };
}

function getSettings(params) {
  const ss = getActiveSpreadsheet();
  const sheet = ss.getSheetByName('settings');
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return { settings: [] };

  const settings = data.slice(1)
    .filter(row => row[0] !== '')
    .map(row => ({
      className: row[0],
      rows:      Number(row[1]),
      cols:      Number(row[2]),
    }));

  return { settings };
}

function saveSettings(data) {
  const ss = getActiveSpreadsheet();
  const sheet = ss.getSheetByName('settings');
  const { settings } = data;

  const lastRow = sheet.getLastRow();
  if (lastRow > 1) sheet.deleteRows(2, lastRow - 1);

  if (settings.length > 0) {
    const rows = settings.map(s => [s.className, s.rows, s.cols]);
    sheet.getRange(2, 1, rows.length, 3).setValues(rows);
  }

  return { success: true };
}

// 指定日（'yyyy-MM-dd'）が休学期間内か。終了日が空なら、開始日以降はずっと休学
function isLeaveDate_(leave, date) {
  if (!leave || !leave.leaveStart) return false;
  return date >= leave.leaveStart && (!leave.leaveEnd || date <= leave.leaveEnd);
}

// 期間集計（CSV出力用）
function getAttendanceSummary(params) {
  const ss = getActiveSpreadsheet();
  const { className, startDate, endDate } = params;

  const matrixData = getAttendanceMatrix({ className, startDate, endDate });
  const { lessons, students, matrix } = matrixData;

  const studentsSheet = ss.getSheetByName('students');
  const studentsData = studentsSheet.getDataRange().getValues();
  const leaveMap = {};
  studentsData.slice(1).filter(row => row[0] === className).forEach(row => {
    leaveMap[String(row[1])] = {
      leaveStart: row[5] ? Utilities.formatDate(new Date(row[5]), 'Asia/Tokyo', 'yyyy-MM-dd') : '',
      leaveEnd:   row[6] ? Utilities.formatDate(new Date(row[6]), 'Asia/Tokyo', 'yyyy-MM-dd') : '',
    };
  });

  const summary = students.map(s => {
    const leave = leaveMap[s.number] || {};

    let lessonCount = 0;
    let absenceCount = 0;
    let leaveLessons = 0;
    lessons.forEach(key => {
      const date = key.split('_')[0];
      const status = (matrix[s.number] || {})[key] || '';
      // 空欄（対象外）・休学期間内・休学として記録されたコマは、授業時数にも欠課にも数えない
      if (status === '' || isLeaveDate_(leave, date) || status === STATUS.LEAVE) {
        leaveLessons++;
        return;
      }
      const DEDUCT_STATUSES = ['出校停止', '忌引'];
      if (!DEDUCT_STATUSES.includes(status)) lessonCount++;
      if (status === STATUS.ABSENT) absenceCount++;
    });

    // 集計期間のすべてのコマが対象外（休学・退学など）の生徒だけ、空欄にする
    if (lessons.length > 0 && leaveLessons === lessons.length) {
      return { number: s.number, name: s.name, lessonCount: '', absenceCount: '', onLeave: true };
    }
    return { number: s.number, name: s.name, lessonCount, absenceCount, onLeave: false };
  });

  return { summary, totalLessons: lessons.length };
}

// クラス追加・削除
function addClass(data) {
  const ss = getActiveSpreadsheet();
  const sheet = ss.getSheetByName('settings');
  const existing = sheet.getDataRange().getValues();
  const exists = existing.slice(1).some(row => row[0] === data.className);
  if (exists) return { error: 'そのクラス名はすでに存在します' };
  const lastRow = sheet.getLastRow();
  sheet.getRange(lastRow + 1, 1, 1, 3).setValues([[data.className, 6, 7]]);
  return { success: true };
}

function deleteClass(data) {
  const ss = getActiveSpreadsheet();
  const sheet = ss.getSheetByName('settings');
  const existing = sheet.getDataRange().getValues();
  for (let i = existing.length - 1; i >= 1; i--) {
    if (existing[i][0] === data.className) {
      sheet.deleteRow(i + 1);
      return { success: true };
    }
  }
  return { error: 'クラスが見つかりません' };
}

// 授業コマ（列）を削除
function deleteLesson(data) {
  const ss = getActiveSpreadsheet();
  const { date, period, className } = data;
  const sheet = ss.getSheetByName(attendanceSheetName(className));
  if (!sheet) return { error: 'シートが見つかりません' };

  const key = lessonKey(date, period);
  const colMap = getLessonColMap(sheet);
  const col = colMap[key];
  if (!col) return { error: 'コマが見つかりません' };

  sheet.deleteColumn(col);
  return { success: true };
}
