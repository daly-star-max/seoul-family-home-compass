// 공유 데이터 검증. data.json 스키마의 핵심 불변식을 확인한다.
export function validateData(d) {
  const errors = [];
  if (!d || typeof d !== 'object') errors.push('최상위가 객체가 아닙니다.');
  if (!d.meta || typeof d.meta !== 'object') errors.push('meta 객체가 없습니다.');
  else {
    if (typeof d.meta.asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(d.meta.asOf))
      errors.push(`meta.asOf 날짜(YYYY-MM-DD)가 올바르지 않습니다: ${d.meta.asOf}`);
  }
  if (!Array.isArray(d.apartments) || d.apartments.length === 0)
    errors.push('apartments 배열이 비어 있습니다.');
  else {
    d.apartments.forEach((a, i) => {
      if (a == null || typeof a !== 'object') { errors.push(`apartments[${i}] 객체 아님`); return; }
      if (!a.id) errors.push(`apartments[${i}].id 없음`);
      if (!a.name) errors.push(`apartments[${i}].name 없음`);
      if (!a.district) errors.push(`apartments[${i}].district 없음`);
      if (!a.prices || typeof a.prices !== 'object') errors.push(`apartments[${i}].prices 없음`);
    });
  }
  if (d.geo && typeof d.geo === 'object' && d.geo.type !== 'FeatureCollection')
    errors.push('geo가 FeatureCollection이 아닙니다.');
  if (errors.length) {
    const err = new Error('데이터 검증 실패:\n  - ' + errors.slice(0, 20).join('\n  - ') +
      (errors.length > 20 ? `\n  ...외 ${errors.length - 20}건` : ''));
    err.details = errors;
    throw err;
  }
  return true;
}
