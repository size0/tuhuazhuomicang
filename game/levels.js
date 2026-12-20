export const levels = [
  { id: 'level_0001', name: '林间野餐', folder: 'level_0001_woodland_picnic' },
  { id: 'level_0002', name: '雨天跳蚤市场', folder: 'level_0002_rainy_market' },
  { id: 'level_0003', name: '深海沉船', folder: 'level_0003_shipwreck' },
];

export function levelUrl(id) {
  return id === levels[0].id ? './' : `?level=${id}`;
}
