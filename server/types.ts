export interface UserRow {
  id: number;
  telegram_id: string | null;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  photo_url: string | null;
  lang: string;
  role: string;
  status: string;
  referral_code: string;
  referred_by: number | null;
  device: string | null;
  signup_ip: string | null;
  created_at: string;
  last_seen_at: string;
}

export interface TaskRow {
  id: number;
  type: string;
  title_ar: string;
  title_en: string;
  desc_ar: string;
  desc_en: string;
  proof_hint_ar: string;
  proof_hint_en: string;
  reward: number;
  active: number;
  is_demo: number;
  sort: number;
  created_at: string;
}

export interface SubmissionRow {
  id: number;
  task_id: number;
  user_id: number;
  proof_text: string | null;
  proof_url: string | null;
  proof_hash: string | null;
  status: string;
  review_note: string | null;
  created_at: string;
  reviewed_at: string | null;
  reviewed_by: number | null;
}

export interface WithdrawalRow {
  id: number;
  user_id: number;
  method: string;
  destination: string;
  amount: number;
  status: string;
  note: string | null;
  payout_ref: string | null;
  created_at: string;
  updated_at: string;
  reviewed_by: number | null;
}

export interface LedgerRow {
  id: number;
  user_id: number;
  bucket: string;
  amount: number;
  type: string;
  note: string | null;
  ref_type: string | null;
  ref_id: string | null;
  created_at: string;
}

export interface Settings {
  rewards: {
    checkin: number;
    ad: number;
    referral: number;
    adDailyLimit: number;
    adCooldownSeconds: number;
    referralQualifyTasks: number;
    adsEnabled: boolean;
  };
  withdrawals: Record<string, { min: number; enabled: boolean }>;
  antiFraud: {
    duplicateProof: boolean;
    maxOpenWithdrawals: number;
    requireApprovedTasksForWithdraw: number;
    maxDemoAccountsPerDevice: number;
  };
  ads: {
    providerName: string;
  };
}
