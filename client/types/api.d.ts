/**
 * API response shapes (profile / 決済). Dùng cho JSDoc @param / IDE; runtime là JS.
 */

export interface PaymentOrderDisplayJa {
  plan?: string;
  period?: string;
  /** 状況ラベル（返金済み・期限切れなど） */
  status?: string;
  [key: string]: unknown;
}

/** Đơn hàng / dòng profile — cùng kiểu với từng phần trong /me và orders[]. */
export interface PaymentOrder {
  cod?: string;
  orderCod?: string;
  status?: string;
  gid?: string;
  expectedAmount?: number;
  am?: number;
  paidAt?: string;
  periodStartAt?: string;
  periodEndAt?: string;
  planType?: string;
  accountType?: string;
  paymentMethod?: string;
  displayJa?: string | PaymentOrderDisplayJa | null;
  [key: string]: unknown;
}

export interface UserMePayments {
  latestPaid: PaymentOrder | null;
  latestPending: PaymentOrder | null;
}

export interface UserMeResponse {
  user?: { name?: string; email?: string };
  payments?: UserMePayments;
  /**
   * Legacy: alias của đơn paid mới nhất khi user đã có ít nhất một đơn paid.
   * Ưu tiên `payments.latestPaid` khi có.
   */
  payment?: PaymentOrder | null;
  role?: string;
  userRole?: string;
  isAdmin?: boolean;
  [key: string]: unknown;
}

export interface SubscriptionChangeCardInfo {
  gid?: string;
  recurringToken?: string;
}

export interface PaymentOrdersResponse {
  total: number;
  limit: number;
  offset: number;
  orders: PaymentOrder[];
  paymentMethodOptions?: string[];
}
