// =============================================
// Students.gs - 生徒データの読み書き
// =============================================

function getStudents(params) {
  const ss = getActiveSpreadsheet();
  const sheet = ss.getSheetByName('students');
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return { students: [] };

  const classFilter = params ? params.className : null;

  const students = data.slice(1)
    .filter(row => row[0] !== '' && (!classFilter || row[0] === classFilter))
    .map(row => ({
      className:  row[0],
      number:     row[1],
      name:       row[2],
      seatRow:    row[3],
      seatCol:    row[4],
      leaveStart: row[5] ? Utilities.formatDate(new Date(row[5]), 'Asia/Tokyo', 'yyyy-MM-dd') : '',
      leaveEnd:   row[6] ? Utilities.formatDate(new Date(row[6]), 'Asia/Tokyo', 'yyyy-MM-dd') : '',
    }));

  return { students };
}

function saveStudents(data) {
  const className = String(data.className).trim();
  const students = data.students || [];

  // CSVの中に同じ出席番号があるときは、何も書き込まずに知らせる
  const seen = {};
  const dup = [];
  students.forEach(s => {
    const k = String(s.number).trim();
    if (seen[k]) dup.push(k);
    seen[k] = true;
  });
  if (dup.length > 0) {
    throw new Error('同じ出席番号が複数あります（' + dup.join('、') + '）。CSVを直してから、もう一度アップロードしてください。');
  }

  // 同時に2つ動かない（二重に押しても、重複しない）
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('ほかの処理が実行中です。少し待ってから、もう一度お試しください。');
  }
  try {
    const ss = getActiveSpreadsheet();
    const sheet = ss.getSheetByName('students');
    const COLS = 7;

    // いまの内容を読む（見出しは、そのまま残す）
    const lastRow = sheet.getLastRow();
    const existing = lastRow >= 2 ? sheet.getRange(2, 1, lastRow - 1, COLS).getValues() : [];
    const isThisClass = row => String(row[0]).trim() === className;

    // 既存の休学情報を退避（出席番号ごと）
    const leaveMap = {};
    existing.forEach(row => {
      if (isThisClass(row) && row[1] !== '') {
        leaveMap[String(row[1])] = { leaveStart: row[5] || '', leaveEnd: row[6] || '' };
      }
    });

    // 他のクラスの行は、そのまま残す（空の行は詰める）
    const kept = existing.filter(row => !isThisClass(row) && row.some(v => v !== ''));

    // このクラスの新しい行（休学情報を引き継ぐ）
    const added = students.map(s => {
      const leave = leaveMap[String(s.number)] || {};
      return [
        className,
        s.number,
        s.name,
        s.seatRow || '',
        s.seatCol || '',
        leave.leaveStart || '',
        leave.leaveEnd   || '',
      ];
    });

    // 書き込みは1回だけ（行が減るときは、余った行を空にする）
    const all = kept.concat(added);
    const total = Math.max(existing.length, all.length);
    while (all.length < total) all.push(new Array(COLS).fill(''));
    if (total > 0) {
      sheet.getRange(2, 1, total, COLS).setValues(all);
    }

    return { success: true, count: students.length };
  } finally {
    lock.releaseLock();
  }
}

// 休学期間の設定
function saveLeaveperiod(data) {
  const ss = getActiveSpreadsheet();
  const sheet = ss.getSheetByName('students');
  const { className, number, leaveStart, leaveEnd } = data;

  const existing = sheet.getDataRange().getValues();
  for (let i = 1; i < existing.length; i++) {
    if (existing[i][0] === className && String(existing[i][1]) === String(number)) {
      sheet.getRange(i + 1, 6).setValue(leaveStart || '');
      sheet.getRange(i + 1, 7).setValue(leaveEnd || '');
      return { success: true };
    }
  }
  return { error: '生徒が見つかりません' };
}
