export interface ParsedQuickTask {
  title: string;
  startPreset: 'now' | 'today' | 'tomorrow';
  startTime: string | null; // "HH:MM" 24h if detected
  durationMinutes: number | null; // e.g. 15, 30, 60, 90, 120
  priority: 'low' | 'medium' | 'high' | 'urgent' | null;
  projectId: string | null;
  projectName: string | null;
}

const PERSIAN_DIGIT_MAP: Record<string, string> = {
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};

function normalizeDigits(str: string): string {
  return str.replace(/[۰-۹٠-٩]/g, (d) => PERSIAN_DIGIT_MAP[d] ?? d);
}

const FA_WORD_NUMBERS: Record<string, number> = {
  'یک': 1, 'یه': 1, 'دو': 2, 'سه': 3, 'چهار': 4, 'پنج': 5,
  'شش': 6, 'شیش': 6, 'هفت': 7, 'هشت': 8, 'نه': 9, 'ده': 10,
  'یازده': 11, 'دوازده': 12, 'نیم': 0.5, 'ربع': 0.25,
};

function pad2(n: number): string {
  return String(Math.max(0, Math.min(23, Math.floor(n)))).padStart(2, '0');
}

export function parseQuickTaskLocal(
  rawInput: string,
  projects: Array<{ id: string; name: string }> = [],
): ParsedQuickTask {
  const original = rawInput.trim();
  let text = normalizeDigits(original);

  let startPreset: 'now' | 'today' | 'tomorrow' = 'today';
  let startTime: string | null = null;
  let durationMinutes: number | null = null;
  let priority: 'low' | 'medium' | 'high' | 'urgent' | null = null;
  let projectId: string | null = null;
  let projectName: string | null = null;

  // 1. Detect start day preset
  if (/(^|\s)(tomorrow|tmrw|tmr|فردا)(\s|$)/i.test(text)) {
    startPreset = 'tomorrow';
    text = text.replace(/(^|\s)(tomorrow|tmrw|tmr|فردا)(\s|$)/gi, ' ');
  } else if (/(^|\s)(now|right now|الان|همین الان|همین‌الان)(\s|$)/i.test(text)) {
    startPreset = 'now';
    text = text.replace(/(^|\s)(now|right now|الان|همین الان|همین‌الان)(\s|$)/gi, ' ');
  } else if (/(^|\s)(today|امروز)(\s|$)/i.test(text)) {
    startPreset = 'today';
    text = text.replace(/(^|\s)(today|امروز)(\s|$)/gi, ' ');
  }

  // 2. Detect priority keywords
  if (/(^|\s)(urgent|asap|فوری|خیلی مهم)(\s|$)/i.test(text)) {
    priority = 'urgent';
    text = text.replace(/(^|\s)(urgent|asap|فوری|خیلی مهم)(\s|$)/gi, ' ');
  } else if (/(^|\s)(high priority|important|مهم|اولویت بالا)(\s|$)/i.test(text)) {
    priority = 'high';
    text = text.replace(/(^|\s)(high priority|important|مهم|اولویت بالا)(\s|$)/gi, ' ');
  } else if (/(^|\s)(low priority|کم اهمیت|اولویت پایین)(\s|$)/i.test(text)) {
    priority = 'low';
    text = text.replace(/(^|\s)(low priority|کم اهمیت|اولویت پایین)(\s|$)/gi, ' ');
  }

  // 3. Detect duration
  // Persian half-hour / combo phrases
  if (/یک\s*و\s*نیم\s*ساعت|1\.5\s*(?:h|hr|hrs|hour|hours|ساعت)/i.test(text)) {
    durationMinutes = 90;
    text = text.replace(/یک\s*و\s*نیم\s*ساعت|1\.5\s*(?:h|hr|hrs|hour|hours|ساعت)/gi, ' ');
  } else if (/نیم\s*ساعت|half\s*(?:an\s*)?hour/i.test(text)) {
    durationMinutes = 30;
    text = text.replace(/نیم\s*ساعت|half\s*(?:an\s*)?hour/gi, ' ');
  } else {
    // Numeric hours/minutes: "2h", "2 hours", "90m", "45 min", "2 ساعت", "30 دقیقه"
    const enHourMin = text.match(/\b(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\s*(?:(\d+)\s*(?:m|min|mins|minute|minutes))?\b/i);
    if (enHourMin) {
      durationMinutes = Math.round(parseFloat(enHourMin[1]) * 60 + (enHourMin[2] ? parseInt(enHourMin[2], 10) : 0));
      text = text.replace(enHourMin[0], ' ');
    } else {
      const enMin = text.match(/\b(\d+)\s*(?:m|min|mins|minute|minutes)\b/i);
      if (enMin) {
        durationMinutes = parseInt(enMin[1], 10);
        text = text.replace(enMin[0], ' ');
      } else {
        const faHourNum = text.match(/(\d+(?:\.\d+)?)\s*ساعت/);
        if (faHourNum) {
          durationMinutes = Math.round(parseFloat(faHourNum[1]) * 60);
          text = text.replace(faHourNum[0], ' ');
        } else {
          const faMinNum = text.match(/(\d+)\s*دقیقه/);
          if (faMinNum) {
            durationMinutes = parseInt(faMinNum[1], 10);
            text = text.replace(faMinNum[0], ' ');
          } else {
            // Persian word hours e.g. "دو ساعت", "سه ساعت"
            const wordMatch = text.match(/(یک|یه|دو|سه|چهار|پنج|شش|شیش)\s*ساعت/);
            if (wordMatch && FA_WORD_NUMBERS[wordMatch[1]]) {
              durationMinutes = Math.round(FA_WORD_NUMBERS[wordMatch[1]] * 60);
              text = text.replace(wordMatch[0], ' ');
            }
          }
        }
      }
    }
  }

  // Clamp duration to sensible bounds
  if (durationMinutes !== null) {
    durationMinutes = Math.max(5, Math.min(480, durationMinutes));
  }

  // 4. Detect start time (English & Persian)
  const enAmPm = text.match(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (enAmPm) {
    let h = parseInt(enAmPm[1], 10);
    const m = enAmPm[2] ? parseInt(enAmPm[2], 10) : 0;
    const meridiem = enAmPm[3].toLowerCase();
    if (meridiem === 'pm' && h < 12) h += 12;
    if (meridiem === 'am' && h === 12) h = 0;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      startTime = `${pad2(h)}:${String(m).padStart(2, '0')}`;
      text = text.replace(enAmPm[0], ' ');
    }
  } else {
    const faTime = text.match(/(?:ساعت\s*)?(\d{1,2})(?::(\d{2}))?\s*(صبح|ظهر|عصر|بعد\s*از\s*ظهر|شب)/);
    if (faTime) {
      let h = parseInt(faTime[1], 10);
      const m = faTime[2] ? parseInt(faTime[2], 10) : 0;
      const part = faTime[3].replace(/\s+/g, '');
      if ((part === 'عصر' || part === 'بعدازظهر' || part === 'شب') && h < 12) {
        h += 12;
      } else if (part === 'صبح' && h === 12) {
        h = 0;
      }
      if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
        startTime = `${pad2(h)}:${String(m).padStart(2, '0')}`;
        text = text.replace(faTime[0], ' ');
      }
    } else {
      const colonTime = text.match(/\b(?:at\s+|ساعت\s*)?(\d{1,2}):(\d{2})\b/i);
      if (colonTime) {
        const h = parseInt(colonTime[1], 10);
        const m = parseInt(colonTime[2], 10);
        if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
          startTime = `${pad2(h)}:${String(m).padStart(2, '0')}`;
          text = text.replace(colonTime[0], ' ');
        }
      } else {
        const faHourOnly = text.match(/ساعت\s*(\d{1,2})(?!\d)/);
        if (faHourOnly) {
          const h = parseInt(faHourOnly[1], 10);
          if (h >= 0 && h <= 23) {
            startTime = `${pad2(h)}:00`;
            text = text.replace(faHourOnly[0], ' ');
          }
        }
      }
    }
  }

  // 5. Match existing project names (longest match first)
  const sortedProjects = [...projects].sort((a, b) => b.name.length - a.name.length);
  for (const proj of sortedProjects) {
    if (!proj.name || proj.name.length < 2) continue;
    const escaped = proj.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:پروژه|project|in|on|برای)?\\s*${escaped}`, 'i');
    if (re.test(text)) {
      projectId = proj.id;
      projectName = proj.name;
      break;
    }
  }

  // Clean up leftover filler whitespace/punctuation
  const cleanedTitle = text
    .replace(/\s+/g, ' ')
    .replace(/^[\s,،.\-–—]+|[\s,،.\-–—]+$/g, '')
    .trim();

  return {
    title: cleanedTitle || original,
    startPreset,
    startTime,
    durationMinutes,
    priority,
    projectId,
    projectName,
  };
}

export function buildScheduledIso(
  preset: 'now' | 'today' | 'tomorrow',
  startTime: string | null,
  durationMinutes: number,
): { due_date: string; scheduled_start: string | null; scheduled_end: string | null } {
  const now = new Date();
  const base = new Date(now);

  if (preset === 'now') {
    const start = new Date(now);
    const end = new Date(start.getTime() + durationMinutes * 60_000);
    return {
      due_date: start.toISOString().slice(0, 10),
      scheduled_start: start.toISOString(),
      scheduled_end: end.toISOString(),
    };
  }

  if (preset === 'tomorrow') {
    base.setUTCDate(base.getUTCDate() + 1);
  }
  const dueDate = base.toISOString().slice(0, 10);

  if (startTime && /^\d{2}:\d{2}$/.test(startTime)) {
    const [hh, mm] = startTime.split(':').map(Number);
    const start = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), hh, mm, 0));
    const end = new Date(start.getTime() + durationMinutes * 60_000);
    return {
      due_date: dueDate,
      scheduled_start: start.toISOString(),
      scheduled_end: end.toISOString(),
    };
  }

  return {
    due_date: dueDate,
    scheduled_start: null,
    scheduled_end: null,
  };
}
