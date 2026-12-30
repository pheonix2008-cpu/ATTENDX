export function validateRequired(value, name) {
  if (value === undefined || value === null || String(value).trim() === "") {
    const error = new Error(`${name} is required`);
    error.status = 400;
    throw error;
  }
  return String(value).trim();
}

export function paginate(req) {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 100));
  return { page, limit, offset: (page - 1) * limit };
}

export function attendanceStats(rows) {
  const conducted = rows.filter(r => r.status === "PRESENT" || r.status === "ABSENT").length;
  const attended = rows.filter(r => r.status === "PRESENT").length;
  const missed = rows.filter(r => r.status === "ABSENT").length;
  const percentage = conducted === 0 ? 0 : (attended / conducted) * 100;
  return { conducted, attended, missed, percentage };
}

export function calculateTarget(attended, conducted, target = 80) {
  if (conducted === 0) {
    return { current: 0, lecturesNeeded: 0, maxMissable: 0, consecutiveNeeded: 0 };
  }
  const current = (attended / conducted) * 100;
  const targetRatio = target / 100;
  let lecturesNeeded = 0;
  if (current < target) {
    for (let n = 1; n <= 10000; n++) {
      if ((attended + n) / (conducted + n) >= targetRatio) {
        lecturesNeeded = n;
        break;
      }
    }
  }
  let maxMissable = 0;
  if (current >= target) {
    for (let n = 1; n <= 10000; n++) {
      if (attended / (conducted + n) >= targetRatio) maxMissable = n;
      else break;
    }
  }
  let consecutiveNeeded = 0;
  if (current < target) {
    consecutiveNeeded = Math.ceil((targetRatio * conducted - attended) / (1 - targetRatio));
  }
  return { current, lecturesNeeded, maxMissable, consecutiveNeeded };
}
