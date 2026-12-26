export type Me = {
  id: number;
  settings_version: number;
  username: string;
  name: string;
  teacher: boolean;
  admin: boolean;
  timezone: string;
};
export type AdminAccount = {
  id: number;
  username: string;
  role: "teacher" | "student";
  active: boolean;
  last_login: string | null;
  sessions: number;
};
export type AdminData = {
  database: boolean;
  redis: "ok" | "unavailable" | "local";
  accounts: AdminAccount[];
  students: number;
  lessons: number;
};
export type Student = {
  profession: string;
  interests: string;
  preferences: string;
  time_difference?: number;
  phrase_requests?: number;
  id: number;
  profile_version: number;
  name: string;
  level: string;
  goal: string;
  timezone: string;
  link: string;
  notes: string;
  archived: boolean;
  joined: boolean;
  continuation: string;
  revision: string;
};
export type Plan = { student: number; month: string; goal: string };
export type Lesson = {
  outline?: Record<string, string>;
  outline_version?: number;
  planned_minutes?: number;
  unestimated?: number;
  series?: string | null;
  changes?: Record<string, unknown>[];
  time_difference?: number;
  id: number;
  material_id?: number;
  revision: number;
  student: number;
  title: string;
  start: string;
  duration: number;
  link: string;
  call_url: string;
  status: "planned" | "completed" | "cancelled" | "missed";
  published: boolean;
  blocks: number;
};
export type Task = {
  previous_ids?: number[];
  priority: boolean;
  skill: string;
  reinforcing: boolean;
  homework: boolean;
  first_answer: string;
  assisted: boolean;
  id: number;
  lesson: number;
  student: number;
  prompt: string;
  due: string;
  status: WorkStatus;
  review: boolean;
  comment: string;
};
export type DeletedLesson = Pick<
  Lesson,
  | "id"
  | "student"
  | "title"
  | "start"
  | "duration"
  | "status"
  | "revision"
  | "published"
>;
export type Notice = {
  month?: string;
  key: string;
  kind: string;
  student: number;
  lesson?: number;
  task?: number;
  read: boolean;
  balance?: number;
};
export type State = {
  voice_minutes?: number;
  deleted_lessons?: DeletedLesson[];
  can_review_words?: boolean;
  notices?: Notice[];
  billing_reminders?: { student: number; balance: number }[];
  created_id?: number;
  initialized: boolean;
  admin_initialized: boolean;
  admin_setup: {
    code: string;
    approved: boolean;
    expires_at: string | null;
  } | null;
  admin?: AdminData | null;
  studio: string;
  slogan: string;
  default_slogan?: string;
  messenger_url?: string;
  mascot: boolean;
  duration: number;
  me: Me | null;
  students: Student[];
  lessons: Lesson[];
  plans: Plan[];
  tasks: Task[];
};
export type WorkStatus =
  "draft" | "submitted" | "correct" | "incorrect" | "returned" | "accepted";
export type Kind =
  | "table"
  | "match"
  | "listening"
  | "text"
  | "link"
  | "file"
  | "choice"
  | "gap"
  | "open"
  | "multi"
  | "order"
  | "fix"
  | "voice";
export type Attempt = {
  receipt?: string;
  attachments?: { name: string; url: string; size: number }[];
  score?: number | null;
  is_test?: boolean;
  skill?: string;
  audio?: string;
  id: number;
  value: string;
  correct: boolean | null;
  comment: string;
  assisted: boolean;
  created: string;
  homework: boolean;
};
export type HistoricalBlock = Omit<
  Block,
  | "history"
  | "has_hint"
  | "file"
  | "filename"
  | "url"
  | "version"
  | "review"
  | "accepted"
> & { file?: string };
export type Block = {
  attachments?: { name: string; url: string; size: number }[];
  history?: HistoricalBlock[];
  priority?: boolean;
  skill?: string;
  adaptive?: import("./adaptive/types").AdaptiveRow | null;
  minutes?: number;
  class_answer: string;
  has_hint: boolean;
  id: number;
  kind: Kind;
  prompt: string;
  visible: boolean;
  choices: string[];
  accepted?: string[];
  hint: string;
  hint_shown: boolean;
  url: string;
  file: string;
  filename: string;
  homework: boolean;
  due: string;
  value: string;
  version: number;
  attempts: Attempt[];
  status: WorkStatus;
  review: boolean;
  comment: string;
};
export type Room = {
  voice_minutes: number;
  classroom?: {
    open: boolean;
    epoch: number;
    until: string | null;
    relay: boolean;
  };
  phrase_requests?: number;
  material_id?: number;
  note_version: number;
  lesson: Lesson;
  student: string;
  summary: string;
  private_note?: string;
  profile_progress?: Pick<Student, "continuation" | "revision">;
  continuation?: string;
  revision?: string;
  blocks: Block[];
};
