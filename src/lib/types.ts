export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  category_id: string;
  category_name: string | null;
  selling_price_paise: number;
  cost_price_paise: number | null;
  emoji: string | null;
  is_active: boolean;
  display_order: number;
}

export interface Category {
  id: string;
  name: string;
  display_order: number;
  is_active: boolean;
}

export interface Reward {
  id: string;
  customer_id: string;
  customer_name: string | null;
  customer_code: string | null;
  name: string;
  description: string | null;
  reward_type: "FREE_PRODUCT" | "MAX_VALUE_ITEM" | "FLAT_DISCOUNT";
  product_id: string | null;
  product_name: string | null;
  category_names: string[] | null;
  value_paise: number;
  max_value_paise: number | null;
  source: string;
  campaign_id: string | null;
  status: "AVAILABLE" | "REDEEMED" | "EXPIRED" | "REVOKED";
  earned_at: string;
  expires_at: string | null;
  redeemed_at: string | null;
  revoked_reason: string | null;
}

export interface LoyaltyProgress {
  program_id: string;
  program_name: string;
  lifetime_visits: number;
  cycle_number: number;
  cycle_position: number;
  cycle_length: number;
  milestones: { visit: number; reward_name: string; achieved: boolean }[];
  next_milestone: number | null;
  next_reward_name: string | null;
  visits_to_next: number | null;
  minimum_bill_paise: number;
  will_earn_stamp?: boolean;
  will_unlock?: string | null;
  note?: string;
}

export interface CustomerStats {
  transactions: number;
  loyalty_visits: number;
  total_spend_paise: number;
  average_bill_paise: number;
  last_visit_at: string | null;
  days_since_last_visit: number | null;
}

export interface Customer {
  id: string;
  customer_code: string;
  name: string;
  phone: string;
  date_of_birth: string | null;
  preferred_product_id: string | null;
  preferred_product_name: string | null;
  whatsapp_opt_in: boolean;
  consent_at: string | null;
  consent_source: string | null;
  source: string;
  referral_code: string;
  /** People who joined with this customer's code; completed = the friend made their first purchase. */
  referral_counts: { total: number; completed: number };
  notes: string | null;
  status: string;
  deletion_requested_at: string | null;
  created_at: string;
  stats: CustomerStats;
  segments: string[];
}

export interface CustomerSummary extends Customer {
  loyalty: LoyaltyProgress | null;
  available_rewards: Reward[];
  qr_token: string | null;
}

export interface ReceiptItem {
  product_id: string;
  name: string;
  category: string | null;
  unit_price_paise: number;
  quantity: number;
  gross_paise: number;
  discount_paise: number;
  line_total_paise: number;
}

export interface Receipt {
  id: string;
  invoice_number: string;
  customer: { id: string; name: string; customer_code: string; phone: string } | null;
  items: ReceiptItem[];
  discounts: { source: string; label: string; amount_paise: number }[];
  subtotal_paise: number;
  discount_paise: number;
  total_paise: number;
  payment_method: string;
  payment_status: string;
  transaction_status: "COMPLETED" | "CANCELLED" | "REFUNDED";
  is_offline: boolean;
  note: string | null;
  completed_at: string;
  cancelled_at: string | null;
  cancel_reason: string | null;
}

export interface CampaignMetrics {
  participants: number;
  rewards_issued: number;
  rewards_redeemed: number;
  redemption_rate: number;
  discount_given_paise: number;
  reward_cost_paise: number;
  total_cost_paise: number;
  attributed_revenue_paise: number;
  entries: number;
  new_customers: number;
  roi_percent: number | null;
}

export interface Campaign {
  id: string;
  name: string;
  description: string | null;
  summary: string;
  campaign_type: string;
  campaign_type_label: string;
  template_key: string | null;
  status: "DRAFT" | "SCHEDULED" | "ACTIVE" | "PAUSED" | "COMPLETED";
  start_at: string;
  end_at: string;
  audience_type: string;
  rules: Record<string, any>;
  reward: Record<string, any>;
  reward_name: string | null;
  limits: Record<string, any>;
  message_template: string | null;
  channels: string[];
  budget_limit_paise: number | null;
  version: number;
  created_at: string;
  activated_at: string | null;
  metrics?: CampaignMetrics;
}

export const SEGMENT_LABELS: Record<string, string> = {
  NEWBIE: "Newbie",
  REGULAR: "Regular",
  CHAI_LOVER: "Chai Lover",
  COFFEE_FAN: "Coffee Fan",
  VIP: "VIP",
  AT_RISK: "At Risk",
  LOST: "Lost",
  CHAMPION: "Champion",
};

export const CAMPAIGN_TYPE_META: Record<string, { label: string; icon: string; help: string }> = {
  VISIT_BASED: { label: "Visit milestones", icon: "🎟️", help: "Reward customers when they reach a number of visits during the campaign." },
  DISCOUNT: { label: "Discount", icon: "🏷️", help: "Money off products or the whole bill, optionally only at certain hours." },
  COMBO: { label: "Combo price", icon: "☕", help: "Sell two or more items together at a special price." },
  REFERRAL: { label: "Bring a friend", icon: "🤝", help: "Both customers get a treat when the friend makes their first purchase." },
  BIRTHDAY: { label: "Birthday", icon: "🎂", help: "A treat appears in the customer's wallet on their birthday." },
  LUCKY_DRAW: { label: "Lucky draw", icon: "🍀", help: "Qualifying bills earn draw entries. You pick the winner at the end." },
  WIN_BACK: { label: "Win back", icon: "💌", help: "Customers returning after a long gap get a welcome-back reward." },
  ENGAGEMENT: { label: "Engagement", icon: "🌟", help: "Stories, polls or challenges. You choose the winning entries." },
};

export const STATUS_STYLES: Record<string, string> = {
  ACTIVE: "bg-leaf-light text-leaf",
  SCHEDULED: "bg-sky-100 text-sky-700",
  DRAFT: "bg-stone-200 text-stone-700",
  PAUSED: "bg-amber-100 text-amber-800",
  COMPLETED: "bg-stone-100 text-stone-500",
  AVAILABLE: "bg-leaf-light text-leaf",
  REDEEMED: "bg-gold-100 text-gold-800",
  EXPIRED: "bg-stone-100 text-stone-500",
  REVOKED: "bg-red-100 text-red-700",
  CANCELLED: "bg-red-100 text-red-700",
  REFUNDED: "bg-red-100 text-red-700",
  QUEUED: "bg-amber-100 text-amber-800",
  SENT: "bg-leaf-light text-leaf",
  SKIPPED: "bg-stone-100 text-stone-500",
  FAILED: "bg-red-100 text-red-700",
  ENTERED: "bg-sky-100 text-sky-700",
  WON: "bg-gold-100 text-gold-800",
  VOID: "bg-stone-100 text-stone-500",
  PENDING: "bg-amber-100 text-amber-800",
};
