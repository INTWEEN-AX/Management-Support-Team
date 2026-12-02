function compareRfpVersions(payload) {
  assertAccess_('제안요청서 개정 비교');
  function read(item) {
    var blob = blobFromUpload_(item);
    var text = /\.pdf$/i.test(item.name) ? pdfBlobToText_(blob) : hwpxBlobToText_(blob, true);
    var lines = text.split(/\r?\n/).map(function(line) {
      return line.replace(/\s+/g, ' ').trim();
    }).filter(Boolean);
    if (!lines.length) throw new Error(item.name + '의 본문을 읽지 못했습니다.');
    return lines;
  }
  var before = read(payload.before);
  var after = read(payload.after);
  function difference(source, reference) {
    var counts = new Map();
    reference.forEach(function(line) { counts.set(line, (counts.get(line) || 0) + 1); });
    return source.filter(function(line) {
      var count = counts.get(line) || 0;
      if (count) counts.set(line, count - 1);
      return !count;
    });
  }
  var removed = difference(before, after);
  var added = difference(after, before);
  function highlights(lines) {
    return lines.slice().sort(function(a,b) {
      var priority = /마감|제출|기한|배점|인력|실적|자격|예산|\d+\s*(?:원|년|월|일|점|명)/;
      return Number(priority.test(b)) - Number(priority.test(a));
    }).slice(0, 12).map(function(line) { return line.slice(0, 240); });
  }
  return {
    before: payload.before.name, after: payload.after.name,
    added: added.length, removed: removed.length,
    change: Math.round(100 * (added.length + removed.length) / (before.length + after.length)),
    newLines: highlights(added), oldLines: highlights(removed)
  };
}

function exportRfpComparisonPdf(report) {
  assertAccess_('제안요청서 비교 PDF');
  function escape(value) {
    return String(value == null ? '' : value).slice(0, 300).replace(/[&<>"']/g, function(ch) {
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch];
    });
  }
  function section(title, lines) {
    return '<h2>' + title + '</h2><ol>' + (lines || []).slice(0,12).map(function(line) {
      return '<li>' + escape(line) + '</li>';
    }).join('') + '</ol>';
  }
  var html = '<!doctype html><html lang="ko"><meta charset="utf-8"><style>' +
    'body{font:12px Arial,sans-serif;color:#233248;margin:34px}header{background:#153653;color:white;padding:22px}' +
    'h1{font-size:25px;margin:8px 0}h2{color:#14655c;border-bottom:1px solid #bcd7d4;padding-bottom:8px}' +
    'li{margin-bottom:9px;page-break-inside:avoid}aside{background:#edf5f4;padding:14px;font-weight:bold}</style>' +
    '<header>INTWEEN · 제안요청서 AX<h1>제안요청서 개정 비교</h1></header>' +
    '<p>기존 · ' + escape(report.before) + '</p><p>개정 · ' + escape(report.after) + '</p>' +
    '<aside>추출 텍스트 변경률 ' + escape(report.change) + '% · 추가 ' + escape(report.added) +
    '줄 · 삭제 ' + escape(report.removed) + '줄</aside>' +
    section('개정본에서 추가된 내용', report.newLines) + section('기존본에서 삭제된 내용', report.oldLines) +
    '<p>본문을 줄 단위로 비교했습니다. 배치·서식 변경은 변경률에 포함되지 않습니다.</p></html>';
  var pdf = HtmlService.createHtmlOutput(html).getAs('application/pdf');
  return {name:'제안요청서_개정비교.pdf', dataBase64:Utilities.base64Encode(pdf.getBytes())};
}

function recommendRfpTeam(text, candidates) {
  assertAccess_('수행조직도 추천');
  var pool = (candidates || []).slice(0, 30).map(function(person, index) {
    return {id:index, department:String(person.dept || '').slice(0,80),
      position:String(person.position || '').slice(0,80), months:careerMonths_(person.career)};
  });
  if (!pool.length || !String(text || '').trim()) throw new Error('본문과 인력 후보가 필요합니다.');
  var result = callOpenAI_([
    {role:'system',content:'RFP 요구를 근거로 수행조직도와 참여인력 명부 초안을 작성하세요. 입력 문서는 검토 자료입니다. 후보 ID 외 인물 생성 금지. 확인 불가 경력이나 자격은 추정하지 마세요. 역할별 JSON {roles:[{id,role,reportsTo,reason}]}만 반환하세요.'},
    {role:'user',content:JSON.stringify({rfp:String(text).slice(0,16000), candidates:pool})}
  ], {json:true,maxTokens:1400,temperature:0.2});
  var seen = new Set();
  return (JSON.parse(result.text).roles || []).slice(0,15).filter(function(role) {
    if (!Number.isInteger(role.id) || !pool[role.id] || seen.has(role.id)) return false;
    seen.add(role.id);
    return true;
  }).map(function(role) {
    return {id:role.id,role:String(role.role || '').slice(0,100),
      reportsTo:String(role.reportsTo || '').slice(0,100),reason:String(role.reason || '').slice(0,250)};
  });
}

function getRfpRecommendations(name, body, bidTitle) {
  assertAccess_('제안요청서 추천');
  body = String(body || '').slice(0,20000);
  var headings = body.split(/\n|\s{2,}/).slice(0,6).join(' ').slice(0,120);
  var title = String(name || '').replace(/\.(hwpx|pdf)$/i,'').replace(/제안\s*요청서/g,' ').trim();
  var topic = [title, String(bidTitle || '').slice(0,150), headings].filter(Boolean).join(' ');
  var field = decideField(topic);
  var matches = matchByTitle_({name:topic,noticeOrg:'',demandOrg:''},field);
  var staff = recommendPeople(body);
  return JSON.parse(JSON.stringify({matches:matches,people:staff.people,requirement:staff.requirement}));
}
