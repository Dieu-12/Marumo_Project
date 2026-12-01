import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Info,
  XCircle,
} from 'lucide-react';
import { normalizeStatusKey } from '../../i18n/translations.js';
import { useLocale } from '../../i18n/useLocale.js';
import './StatusBadge.css';

const STATUS_STYLE_MAP = {
  ACTIVE: { tone: 'success', Icon: CheckCircle2 },
  NOW_SHOWING: { tone: 'success', Icon: CheckCircle2 },
  PUBLISHED: { tone: 'success', Icon: CheckCircle2 },
  CONFIRMED: { tone: 'info', Icon: CheckCircle2 },
  COMPLETED: { tone: 'success', Icon: CheckCircle2 },
  SUCCESS: { tone: 'success', Icon: CheckCircle2 },
  ISSUED: { tone: 'info', Icon: CheckCircle2 },
  USED: { tone: 'success', Icon: CheckCircle2 },
  READY: { tone: 'success', Icon: CheckCircle2 },
  AVAILABLE: { tone: 'success', Icon: CheckCircle2 },
  SCHEDULED: { tone: 'info', Icon: Clock },
  OPEN_FOR_BOOKING: { tone: 'success', Icon: CheckCircle2 },
  BOOKED: { tone: 'info', Icon: CheckCircle2 },
  SOLD: { tone: 'info', Icon: CheckCircle2 },
  COMING_SOON: { tone: 'info', Icon: Info },
  UPCOMING: { tone: 'info', Icon: Info },
  PENDING: { tone: 'warning', Icon: Clock },
  HELD: { tone: 'warning', Icon: Clock },
  PENDING_PAYMENT: { tone: 'warning', Icon: Clock },
  PROCESSING: { tone: 'warning', Icon: Clock },
  PREPARING: { tone: 'warning', Icon: Clock },
  MAINTENANCE: { tone: 'warning', Icon: AlertTriangle },
  DELAYED: { tone: 'warning', Icon: AlertTriangle },
  ON_LEAVE: { tone: 'warning', Icon: Clock },
  SOLD_OUT: { tone: 'warning', Icon: AlertTriangle },
  DRAFT: { tone: 'neutral', Icon: Clock },
  NOT_STARTED: { tone: 'neutral', Icon: Clock },
  INACTIVE: { tone: 'neutral', Icon: Ban },
  UNAVAILABLE: { tone: 'neutral', Icon: Ban },
  ENDED: { tone: 'neutral', Icon: Ban },
  EXPIRED: { tone: 'neutral', Icon: Ban },
  ARCHIVED: { tone: 'neutral', Icon: Ban },
  CLOSED: { tone: 'neutral', Icon: Ban },
  BLOCKED: { tone: 'danger', Icon: Ban },
  VOIDED: { tone: 'danger', Icon: XCircle },
  CANCELLED: { tone: 'danger', Icon: XCircle },
  FAILED: { tone: 'danger', Icon: XCircle },
  DISABLED: { tone: 'danger', Icon: Ban },
  SUSPENDED: { tone: 'danger', Icon: Ban },
  REVOKED: { tone: 'danger', Icon: Ban },
};

export function StatusBadge({ status }) {
  const { tStatus } = useLocale();
  const normalized = normalizeStatusKey(status);
  const entry = STATUS_STYLE_MAP[normalized] || { tone: 'neutral', Icon: Info };
  const { tone, Icon } = entry;
  return (
    <span className={`status-badge status-badge--${tone}`}>
      <Icon size={12} strokeWidth={2.2} aria-hidden="true" />
      <span>{tStatus(status)}</span>
    </span>
  );
}
