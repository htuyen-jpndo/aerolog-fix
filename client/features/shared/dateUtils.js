import moment from 'moment-timezone';

export function normalizeDate(date) {
  return moment(date).tz("Asia/Tokyo").format('YYYY-MM-DD');
}
