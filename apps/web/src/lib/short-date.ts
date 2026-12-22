const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A yyyy-mm-dd day as people say it: "Dec 21", with the year only when it isn't this year
 * ("Dec 21, 2025"). An empty or broken value gives "".
 */
export function shortDate(value: string, today = new Date()): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return '';
  const [, y, m, d] = match;
  const month = MONTHS[Number(m) - 1];
  if (!month) return '';
  const thisYear = today.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }).slice(0, 4);
  return `${month} ${Number(d)}${y === thisYear ? '' : `, ${y}`}`;
}
