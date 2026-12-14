/*
 * Файл Excel (.xlsx) и CSV прямо в браузере организатора — без сервера и сторонних библиотек.
 * Данные приходят из Apps Script (действие «export», только после входа администратора),
 * файл собирается здесь и сохраняется на компьютер. В Google Таблице при этом ничего не меняется.
 *
 *   MCVExport.sheets(data)          → [{ name, columns:[{title,width,type}], rows:[[…]], tab, look, total }]
 *   MCVExport.xlsx(sheets, tz)      → Blob (.xlsx)
 *   MCVExport.csv(sheet, tz)        → Blob (.csv, UTF-8 с BOM — Excel откроет кириллицу правильно)
 *   MCVExport.download(blob, name)
 *
 * Оформление: шрифт Arial, тёмно-синяя шапка, рамки, полосы через строку, цветные ярлыки листов,
 * печать по ширине листа с повтором шапки. «Итоги» — золото, серебро и бронза у первых мест, полоса
 * доли; «Классы» — подсветка «кто за кого» от белого к синему. Строки «Итого» считаются формулой
 * SUBTOTAL — при фильтре по колонке сумма пересчитывается по видимым строкам. В CSV их нет.
 */
(function () {
  'use strict';

  const ROLE_RU = { student: 'Ученик', teacher: 'Учитель' };
  const VIA_RU = { qr: 'QR-код', admin: 'Вручную' };

  function groupSort(a, b) {
    const ga = parseInt(a, 10) || 0;
    const gb = parseInt(b, 10) || 0;
    return ga - gb || String(a).localeCompare(String(b), 'ru');
  }

  /* ───────── листы: те же, что были в файле прошлой версии ───────── */
  function sheets(d) {
    const teamsAll = d.teams || [];
    const TEAMS = teamsAll.filter((t) => t.active !== false);
    const teamIndex = new Map(teamsAll.map((t, i) => [t.id, i]));
    const tn = (id) => { const t = teamsAll.find((x) => x.id === id); return t ? t.name.ru : id; };
    const people = d.people.map((r) => ({ id: r[0], name: r[1], role: r[2], group: r[3], via: r[4], at: r[5] }));
    const personById = new Map(people.map((p) => [p.id, p]));
    const votes = d.votes.map((r) => {
      const p = personById.get(r[1]) || { name: '', role: 'student', group: '' };
      return { id: r[0], personId: r[1], round: r[2], teamId: r[3], no: r[4], via: r[5], at: r[6], name: p.name, role: p.role, group: p.group };
    }).sort((a, b) => a.no - b.no);
    const maxRound = Math.max(d.round || 1, ...votes.map((v) => v.round), 1);
    const roundNos = Array.from({ length: maxRound }, (_, i) => i + 1);
    const byPerson = new Map();
    for (const v of votes) {
      if (!byPerson.has(v.personId)) byPerson.set(v.personId, []);
      byPerson.get(v.personId).push(v);
    }

    // 1. Участники: кто, сколько раз и за кого голосовал
    const sortedPeople = people.slice().sort((a, b) => (a.role === b.role ? 0 : a.role === 'student' ? -1 : 1)
      || groupSort(a.group, b.group) || a.name.localeCompare(b.name, 'ru'));
    const peopleSheet = {
      name: 'Участники',
      tab: '0E2259',
      columns: [
        { title: '№', width: 6, type: 'number' }, { title: 'Имя', width: 28 }, { title: 'Роль', width: 10 }, { title: 'Класс', width: 8 },
        { title: 'Сколько раз голосовал', width: 13, type: 'number' },
        ...roundNos.map((n) => ({ title: `Раунд ${n}`, width: 18 })),
        { title: 'Первый голос', width: 20, type: 'date' }, { title: 'Последний голос', width: 20, type: 'date' },
        { title: 'Способ', width: 14 },
      ],
      rows: sortedPeople.map((p, i) => {
        const vs = byPerson.get(p.id) || [];
        const pick = {};
        for (const v of vs) pick[v.round] = tn(v.teamId);
        const times = vs.map((v) => v.at);
        return [
          i + 1, p.name, ROLE_RU[p.role] || p.role, p.role === 'teacher' ? '—' : p.group, vs.length,
          ...roundNos.map((n) => pick[n] || ''),
          times.length ? Math.min(...times) : '', times.length ? Math.max(...times) : '',
          vs.some((v) => v.via === 'admin') ? 'Есть вручную' : VIA_RU.qr,
        ];
      }),
    };

    // 2. Голоса: каждая строка — один голос (как лист Votes в Google Таблице; последняя колонка — его vote_id)
    const votesSheet = {
      name: 'Голоса',
      tab: '2F6BE0',
      columns: [
        { title: '№ голоса', width: 9, type: 'number' }, { title: 'Время', width: 20, type: 'date' }, { title: 'Раунд', width: 8, type: 'number' },
        { title: 'Имя', width: 28 }, { title: 'Роль', width: 10 }, { title: 'Класс', width: 8 }, { title: 'Страна', width: 20 }, { title: 'Способ', width: 11 },
        { title: 'ID голоса', width: 18 },
      ],
      rows: votes.map((v) => [v.no, v.at, v.round, v.name, ROLE_RU[v.role] || v.role, v.role === 'teacher' ? '—' : v.group, tn(v.teamId), VIA_RU[v.via] || v.via, v.id]),
    };

    // 3. Итоги по странам: всего и по раундам, от учеников и учителей
    const total = votes.length;
    const agg = new Map(TEAMS.map((t) => [t.id, { all: 0, s: 0, t: 0, r: {} }]));
    for (const v of votes) {
      const a = agg.get(v.teamId);
      if (!a) continue;
      a.all++;
      if (v.role === 'teacher') a.t++; else a.s++;
      a.r[v.round] = (a.r[v.round] || 0) + 1;
    }
    const order = TEAMS.slice().sort((a, b) => agg.get(b.id).all - agg.get(a.id).all || teamIndex.get(a.id) - teamIndex.get(b.id));
    let rank = 0;
    let prev = null;
    const resultsSheet = {
      name: 'Итоги',
      tab: 'E3B341',
      look: { medals: true, bar: 3 },
      total: { label: 'Итого', at: 1, sum: [2, ...roundNos.map((n, i) => 4 + i), 4 + roundNos.length, 5 + roundNos.length] },
      columns: [
        { title: 'Место', width: 7, type: 'number' }, { title: 'Страна', width: 22 }, { title: 'Всего голосов', width: 12, type: 'number' },
        { title: 'Доля, %', width: 14, type: 'number', dec: 1 },
        ...roundNos.map((n) => ({ title: `Раунд ${n}`, width: 10, type: 'number' })),
        { title: 'От учеников', width: 11, type: 'number' }, { title: 'От учителей', width: 11, type: 'number' },
      ],
      rows: order.map((t, i) => {
        const a = agg.get(t.id);
        if (a.all !== prev) { rank = i + 1; prev = a.all; }
        return [rank, t.name.ru, a.all, total ? Math.round((a.all / total) * 1000) / 10 : 0, ...roundNos.map((n) => a.r[n] || 0), a.s, a.t];
      }),
    };

    // 4. Классы × страны
    const grpOf = (v) => (v.role === 'teacher' ? 'Учителя' : v.group);
    const grpList = [...new Set(votes.filter((v) => v.role === 'student').map((v) => v.group))].sort(groupSort);
    if (votes.some((v) => v.role === 'teacher')) grpList.push('Учителя');
    const peopleIn = new Map();
    for (const p of people) {
      const g = p.role === 'teacher' ? 'Учителя' : p.group;
      peopleIn.set(g, (peopleIn.get(g) || 0) + 1);
    }
    const classSheet = {
      name: 'Классы',
      tab: '7B5CE0',
      look: { heat: 3, zebraTo: 2 },
      total: { label: 'Всего', at: 0, sum: [1, 2, ...TEAMS.map((t, i) => 3 + i)] },
      columns: [
        { title: 'Класс', width: 10 }, { title: 'Людей', width: 8, type: 'number' }, { title: 'Голосов', width: 9, type: 'number' },
        ...TEAMS.map((t) => ({ title: t.name.ru, width: Math.max(9, Math.min(18, t.name.ru.length + 2)), type: 'number' })),
      ],
      rows: grpList.map((g) => {
        const vs = votes.filter((v) => grpOf(v) === g);
        return [g, peopleIn.get(g) || 0, vs.length, ...TEAMS.map((t) => vs.filter((v) => v.teamId === t.id).length)];
      }),
    };

    // 5. Раунды
    const roundsSheet = {
      name: 'Раунды',
      tab: '22A39A',
      total: { label: 'Всего', at: 0, sum: [2, 3, 4] },
      columns: [
        { title: 'Раунд', width: 8, type: 'number' }, { title: 'Начало', width: 20, type: 'date' }, { title: 'Голосов', width: 9, type: 'number' },
        { title: 'Учеников', width: 10, type: 'number' }, { title: 'Учителей', width: 10, type: 'number' },
      ],
      rows: (d.rounds || []).map((r) => {
        const vs = votes.filter((v) => v.round === r.no);
        return [r.no, r.at, vs.length, vs.filter((v) => v.role === 'student').length, vs.filter((v) => v.role === 'teacher').length];
      }),
    };

    // 6. Журнал
    const logSheet = {
      name: 'Журнал',
      tab: '8A93A6',
      columns: [{ title: 'Время', width: 20, type: 'date' }, { title: 'Событие', width: 70 }],
      rows: (d.log || []).map((e) => [e[0], e[1]]),
    };

    return [peopleSheet, votesSheet, resultsSheet, classSheet, roundsSheet, logSheet];
  }

  /* ───────── время → дата Excel в часовом поясе мероприятия ───────── */
  function dateParts(tz) {
    let f;
    try {
      f = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz || 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
      });
    } catch (_) {
      f = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    }
    return (ms) => {
      const p = {};
      for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
      return p;
    };
  }
  function excelDate(parts, ms) {
    const p = parts(ms);
    // до целой секунды и полная точность числа: иначе 12:05:00 читается как 12:04:59,999 и показывается «12:04:59»
    const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
    return (local / 1000 + 2209161600) / 86400;
  }
  function stamp(tz) {
    const p = dateParts(tz)(Date.now());
    return `${p.year}-${p.month}-${p.day}_${String(+p.hour % 24).padStart(2, '0')}-${p.minute}`;
  }

  /* ───────── .xlsx ───────── */
  const BAD_XML = new RegExp('[' + String.fromCharCode(0) + '-' + String.fromCharCode(8) + String.fromCharCode(11, 12)
    + String.fromCharCode(14) + '-' + String.fromCharCode(31) + String.fromCharCode(0xFFFE, 0xFFFF) + ']', 'g');
  function esc(s) {
    return String(s).replace(BAD_XML, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function colName(i) {
    let s = '';
    i += 1;
    while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
    return s;
  }
  /* номера стилей ячеек — см. STYLES ниже */
  const XF = { head: 1, date: 2, num: 3, text: 4, dec: 5, totLabel: 6, totNum: 7 };
  const cellStyle = (c) => (c.type === 'date' ? XF.date : c.type === 'number' ? (c.dec ? XF.dec : XF.num) : XF.text);

  function sheetXml(sh, parts, first) {
    const cols = sh.columns;
    const look = sh.look || {};
    const last = colName(cols.length - 1);
    const n = sh.rows.length + 1;
    const withTotal = !!(sh.total && sh.rows.length);
    const out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + '<sheetPr>' + (sh.tab ? `<tabColor rgb="FF${sh.tab}"/>` : '') + '<pageSetUpPr fitToPage="1"/></sheetPr>'
      + `<dimension ref="A1:${last}${n + (withTotal ? 1 : 0)}"/>`
      + `<sheetViews><sheetView showGridLines="0"${first ? ' tabSelected="1"' : ''} workbookViewId="0">`
      + '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>'
      + '<sheetFormatPr defaultRowHeight="18" customHeight="1"/><cols>'];
    cols.forEach((c, i) => out.push(`<col min="${i + 1}" max="${i + 1}" width="${c.width || 14}" customWidth="1"/>`));
    out.push('</cols><sheetData><row r="1" ht="32" customHeight="1">');
    cols.forEach((c, i) => out.push(`<c r="${colName(i)}1" t="inlineStr" s="${XF.head}"><is><t>${esc(c.title)}</t></is></c>`));
    out.push('</row>');
    sh.rows.forEach((row, ri) => {
      const r = ri + 2;
      out.push(`<row r="${r}">`);
      cols.forEach((c, ci) => {
        const v = row[ci];
        const ref = `${colName(ci)}${r}`;
        const st = cellStyle(c);
        if (v == null || v === '') out.push(`<c r="${ref}" s="${st}"/>`); // пустая ячейка — с рамкой, как соседние
        else if (c.type === 'number' && Number.isFinite(Number(v))) out.push(`<c r="${ref}" s="${st}"><v>${Number(v)}</v></c>`);
        else if (c.type === 'date' && Number.isFinite(Number(v))) out.push(`<c r="${ref}" s="${st}"><v>${excelDate(parts, Number(v))}</v></c>`);
        // текст — «встроенная строка»: Excel никогда не примет её за формулу
        else out.push(`<c r="${ref}" t="inlineStr" s="${XF.text}"><is><t xml:space="preserve">${esc(v)}</t></is></c>`);
      });
      out.push('</row>');
    });
    // строка «Итого»: формула SUBTOTAL(109) и готовое значение — его видно и там, где формулы не считаются
    if (withTotal) {
      const r = n + 1;
      out.push(`<row r="${r}" ht="22" customHeight="1">`);
      cols.forEach((c, ci) => {
        const ref = `${colName(ci)}${r}`;
        if (ci === sh.total.at) out.push(`<c r="${ref}" t="inlineStr" s="${XF.totLabel}"><is><t>${esc(sh.total.label)}</t></is></c>`);
        else if (sh.total.sum.includes(ci)) {
          const L = colName(ci);
          const sum = sh.rows.reduce((a, row) => a + (Number(row[ci]) || 0), 0);
          out.push(`<c r="${ref}" s="${XF.totNum}"><f>SUBTOTAL(109,${L}2:${L}${n})</f><v>${sum}</v></c>`);
        } else out.push(`<c r="${ref}" s="${XF.totNum}"/>`);
      });
      out.push('</row>');
    }
    out.push('</sheetData>');
    if (sh.rows.length) {
      out.push(`<autoFilter ref="A1:${last}${n}"/>`);
      const rng = (a, b) => `${colName(a)}2:${colName(b)}${n}`;
      let pr = 1;
      // первые места и полосы через строку — в одном блоке: где оба правила верны, побеждает первое
      const rules = [];
      if (look.medals) [1, 2, 3].forEach((k) => rules.push(`<cfRule type="expression" dxfId="${k}" priority="${pr++}"><formula>$A2=${k}</formula></cfRule>`));
      rules.push(`<cfRule type="expression" dxfId="0" priority="${pr++}"><formula>MOD(ROW(),2)=1</formula></cfRule>`);
      const zebraTo = look.zebraTo != null ? look.zebraTo : cols.length - 1;
      out.push(`<conditionalFormatting sqref="${rng(0, zebraTo)}">${rules.join('')}</conditionalFormatting>`);
      if (look.bar != null) {
        out.push(`<conditionalFormatting sqref="${rng(look.bar, look.bar)}"><cfRule type="dataBar" priority="${pr++}">`
          + '<dataBar><cfvo type="num" val="0"/><cfvo type="max"/><color rgb="FFE8B84A"/></dataBar></cfRule></conditionalFormatting>');
      }
      if (look.heat != null && look.heat < cols.length) {
        out.push(`<conditionalFormatting sqref="${rng(look.heat, cols.length - 1)}"><cfRule type="colorScale" priority="${pr++}">`
          + '<colorScale><cfvo type="num" val="0"/><cfvo type="max"/><color rgb="FFFFFFFF"/><color rgb="FF8EAEF0"/></colorScale></cfRule></conditionalFormatting>');
      }
    }
    out.push('<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/>'
      + '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>'
      + '<headerFooter><oddFooter>&amp;L&amp;A&amp;RСтр. &amp;P из &amp;N</oddFooter></headerFooter></worksheet>');
    return out.join('');
  }
  const BORDER = (c) => `<left style="thin"><color rgb="FF${c}"/></left><right style="thin"><color rgb="FF${c}"/></right>`
    + `<top style="thin"><color rgb="FF${c}"/></top><bottom style="thin"><color rgb="FF${c}"/></bottom><diagonal/>`;
  const FILL = (c) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`;
  const DXF_FILL = (c) => `<fill><patternFill patternType="solid"><bgColor rgb="FF${c}"/></patternFill></fill>`;
  const MID = '<alignment horizontal="center" vertical="center"/>';
  const STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<numFmts count="2"><numFmt numFmtId="164" formatCode="dd.mm.yyyy hh:mm:ss"/><numFmt numFmtId="165" formatCode="0.0"/></numFmts>'
    + '<fonts count="3">'
    + '<font><sz val="10"/><color rgb="FF1E2640"/><name val="Arial"/><family val="2"/></font>'
    + '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/><family val="2"/></font>'
    + '<font><b/><sz val="10"/><color rgb="FF0E2259"/><name val="Arial"/><family val="2"/></font></fonts>'
    + '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
    + FILL('0E2259') + FILL('E9EDF7') + '</fills>'
    + '<borders count="4"><border><left/><right/><top/><bottom/><diagonal/></border>'
    + `<border>${BORDER('D5DAE5')}</border><border>${BORDER('34457E')}</border>`
    + '<border><left style="thin"><color rgb="FFD5DAE5"/></left><right style="thin"><color rgb="FFD5DAE5"/></right>'
    + '<top style="medium"><color rgb="FF0E2259"/></top><bottom style="thin"><color rgb="FFD5DAE5"/></bottom><diagonal/></border></borders>'
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + '<cellXfs count="8">'
    + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
    + '<xf numFmtId="0" fontId="1" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
    + `<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1">${MID}</xf>`
    + `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1">${MID}</xf>`
    + '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>'
    + `<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1">${MID}</xf>`
    + '<xf numFmtId="0" fontId="2" fillId="3" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>'
    + `<xf numFmtId="0" fontId="2" fillId="3" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${MID}</xf>`
    + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    // условное оформление: 0 — полоса через строку, 1–3 — золото, серебро, бронза
    + '<dxfs count="4">'
    + `<dxf>${DXF_FILL('F4F6FB')}</dxf>`
    + `<dxf><font><b/></font>${DXF_FILL('FFEDB8')}</dxf>`
    + `<dxf><font><b/></font>${DXF_FILL('E6EAF1')}</dxf>`
    + `<dxf><font><b/></font>${DXF_FILL('F8DCC4')}</dxf>`
    + '</dxfs></styleSheet>';

  function workbookFiles(list, tz) {
    const parts = dateParts(tz);
    const names = [];
    list.forEach((sh) => {
      let nm = String(sh.name).replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Лист';
      let k = 2;
      while (names.includes(nm)) nm = `${nm.slice(0, 28)} ${k++}`;
      names.push(nm);
    });
    const q = (nm) => `'${esc(nm.replace(/'/g, "''"))}'`;
    const defined = names.map((nm, i) => (list[i].rows.length
      ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${q(nm)}!$A$1:$${colName(list[i].columns.length - 1)}$${list[i].rows.length + 1}</definedName>`
      : '') + `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${q(nm)}!$1:$1</definedName>`).join('');
    const files = [];
    files.push(['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + list.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
      + '</Types>']);
    files.push(['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
      + '</Relationships>']);
    files.push(['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + '<sheets>' + names.map((nm, i) => `<sheet name="${esc(nm)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets>'
      + (defined ? `<definedNames>${defined}</definedNames>` : '')
      + '</workbook>']);
    files.push(['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + list.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
      + `<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
      + '</Relationships>']);
    files.push(['xl/styles.xml', STYLES]);
    list.forEach((sh, i) => files.push([`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sh, parts, i === 0)]));
    return files;
  }

  /* ZIP без сжатия (метод «stored»): работает в любом браузере, Excel открывает такие файлы */
  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(buf) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function zip(files) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    for (const [name, content] of files) {
      const data = enc.encode(content);
      const nm = enc.encode(name);
      const crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true); // имена в UTF-8
      local.setUint16(8, 0, true); // без сжатия
      local.setUint16(10, 0, true);
      local.setUint16(12, 0x21, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, nm.length, true);
      local.setUint16(28, 0, true);
      parts.push(local.buffer, nm, data);
      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true);
      cen.setUint16(4, 20, true);
      cen.setUint16(6, 20, true);
      cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true);
      cen.setUint16(12, 0, true);
      cen.setUint16(14, 0x21, true);
      cen.setUint32(16, crc, true);
      cen.setUint32(20, data.length, true);
      cen.setUint32(24, data.length, true);
      cen.setUint16(28, nm.length, true);
      cen.setUint32(42, offset, true);
      central.push(cen.buffer, nm);
      offset += 30 + nm.length + data.length;
    }
    const cdSize = central.reduce((s, b) => s + b.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);
    return [...parts, ...central, end.buffer];
  }

  function xlsx(list, tz) {
    return new Blob(zip(workbookFiles(list, tz)), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  /* ───────── CSV ───────── */
  function csvText(sheet, tz) {
    const parts = dateParts(tz);
    const fmt = (ms) => { const p = parts(ms); return `${p.year}-${p.month}-${p.day} ${String(+p.hour % 24).padStart(2, '0')}:${p.minute}:${p.second}`; };
    const cell = (v, type) => {
      if (v == null || v === '') return '';
      let s = type === 'date' ? fmt(Number(v)) : String(v);
      if (type !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; // защита от «формул» в Excel
      return /[",\r\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [sheet.columns.map((c) => cell(c.title)).join(',')];
    for (const r of sheet.rows) lines.push(sheet.columns.map((c, i) => cell(r[i], c.type)).join(','));
    return lines.join('\r\n') + '\r\n';
  }
  function csv(sheet, tz) {
    return new Blob([String.fromCharCode(0xFEFF) + csvText(sheet, tz)], { type: 'text/csv;charset=utf-8' });
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  window.MCVExport = { sheets, xlsx, csv, csvText, download, stamp, _zip: zip, _sheetXml: sheetXml };
})();
