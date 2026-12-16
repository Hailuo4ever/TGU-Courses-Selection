export const schema = `
  CREATE TABLE IF NOT EXISTS semesters (
    zxjxjhh TEXT PRIMARY KEY CHECK (length(trim(zxjxjhh)) > 0),
    zxjxjhm TEXT NOT NULL,
    total_courses INTEGER NOT NULL CHECK (total_courses >= 0),
    synced_at TEXT NOT NULL,
    is_current INTEGER NOT NULL DEFAULT 1 CHECK (is_current IN (0, 1))
  ) STRICT;

  CREATE UNIQUE INDEX IF NOT EXISTS current_semester
    ON semesters(is_current) WHERE is_current = 1;

  CREATE TABLE IF NOT EXISTS dictionaries (
    type TEXT NOT NULL CHECK (type IN ('kkxsh', 'kclb')),
    code TEXT NOT NULL,
    label TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    PRIMARY KEY (type, code)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS bell_schedule (
    period INTEGER PRIMARY KEY CHECK (period BETWEEN 1 AND 10),
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    day_part TEXT NOT NULL CHECK (day_part IN ('morning', 'afternoon', 'evening'))
  ) STRICT;

  CREATE TABLE IF NOT EXISTS courses (
    zxjxjhh TEXT NOT NULL REFERENCES semesters(zxjxjhh),
    kch TEXT NOT NULL CHECK (length(trim(kch)) > 0),
    kxh TEXT NOT NULL CHECK (length(trim(kxh)) > 0),
    kcm TEXT NOT NULL,
    xf REAL NOT NULL DEFAULT 0,
    kkxsh TEXT NOT NULL DEFAULT '',
    kkxsm TEXT NOT NULL DEFAULT '',
    kclbdm TEXT NOT NULL DEFAULT '',
    kclbmc TEXT NOT NULL DEFAULT '',
    kslxdm TEXT NOT NULL DEFAULT '',
    kslxmc TEXT NOT NULL DEFAULT '',
    teachers_norm TEXT NOT NULL DEFAULT '',
    raw_jsm TEXT NOT NULL DEFAULT '',
    xss INTEGER,
    bjh TEXT,
    campuses_json TEXT NOT NULL DEFAULT '[]',
    has_schedule INTEGER NOT NULL DEFAULT 1 CHECK (has_schedule IN (0, 1)),
    PRIMARY KEY (zxjxjhh, kch, kxh)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS course_slots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    zxjxjhh TEXT NOT NULL,
    kch TEXT NOT NULL,
    kxh TEXT NOT NULL,
    skzc TEXT NOT NULL CHECK (length(skzc) >= 24 AND skzc NOT GLOB '*[^01]*'),
    zcsm TEXT NOT NULL,
    skxq INTEGER NOT NULL CHECK (skxq BETWEEN 1 AND 7),
    skjc INTEGER NOT NULL CHECK (skjc BETWEEN 1 AND 10),
    cxjc INTEGER NOT NULL CHECK (cxjc >= 1 AND skjc + cxjc - 1 <= 10),
    xqh TEXT NOT NULL DEFAULT '',
    xqm TEXT NOT NULL DEFAULT '',
    jxlm TEXT NOT NULL DEFAULT '',
    jasm TEXT NOT NULL DEFAULT '',
    jsm TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (zxjxjhh, kch, kxh) REFERENCES courses(zxjxjhh, kch, kxh)
  ) STRICT;

  CREATE INDEX IF NOT EXISTS slots_by_course ON course_slots(zxjxjhh, kch, kxh);

  CREATE TABLE IF NOT EXISTS plans (
    id TEXT PRIMARY KEY,
    zxjxjhh TEXT NOT NULL REFERENCES semesters(zxjxjhh),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (id, zxjxjhh)
  ) STRICT;

  -- 方案条目只依赖所属方案。课程缓存允许整批替换，停开班次仍须保留。
  CREATE TABLE IF NOT EXISTS plan_items (
    plan_id TEXT NOT NULL,
    zxjxjhh TEXT NOT NULL,
    kch TEXT NOT NULL,
    kxh TEXT NOT NULL,
    color_seed TEXT,
    added_at TEXT NOT NULL,
    PRIMARY KEY (plan_id, zxjxjhh, kch, kxh),
    FOREIGN KEY (plan_id, zxjxjhh) REFERENCES plans(id, zxjxjhh) ON DELETE CASCADE
  ) STRICT;
`
