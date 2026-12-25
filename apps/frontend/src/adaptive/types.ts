import type { Content } from "../library/shared";
import type { Attempt } from "../types";

export type Question = Content & { kind: "gap" | "choice" };

export type AdaptiveConfig = {
  hint: string;
  explanation: string;
  steps: Question[];
  warmup: Question | null;
};

export type Step = Pick<Question, "kind" | "prompt" | "choices" | "hint"> & {
  step: number;
  hint_shown: boolean;
  attempts: Attempt[];
  accepted?: string[];
};

export type AdaptiveRow = {
  pending: boolean;
  total: number;
  completed: number;
  explanation: string;
  steps: Step[];
  version: number;
  value: string;
  warmup?: Question | null;
};
