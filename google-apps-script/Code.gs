/**
 * Habiestilo Digital Signage — Exportação Mensal para Google Sheets
 *
 * Como instalar:
 * 1. Abra a folha Google Sheets "Habiestilo".
 * 2. Vá a: Extensões -> Apps Script.
 * 3. Apague o código existente e cole todo este ficheiro.
 * 4. (Opcional) Defina uma chave secreta em WEBHOOK_SECRET abaixo e use a mesma no Render (SHEETS_WEBHOOK_SECRET).
 * 5. Clique em "Implementar" -> "Nova implementação" -> Tipo: "Aplicação Web".
 *    - Executar como: "Eu" (a sua conta)
 *    - Quem tem acesso: "Qualquer pessoa"
 * 6. Copie o URL da Aplicação Web gerado e cole-o no Render na variável SHEETS_WEBHOOK_URL.
 */

var WEBHOOK_SECRET = ''; // Opcional: coloque aqui uma palavra-chave e a mesma em SHEETS_WEBHOOK_SECRET no Render
var COST_PUBLISHED = 10;
var COST_MAINTAINED = 0;
var COST_RETIRED = 0;
var TIMEZONE = 'Europe/Lisbon';

var MONTHS_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

function doGet() {
  return jsonResponse({
    ok: true,
    service: 'Habiestilo Sheets Sync',
    timestamp: new Date().toISOString(),
  });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    if (WEBHOOK_SECRET && payload.secret !== WEBHOOK_SECRET) {
      return jsonResponse({ ok: false, error: 'Chave secreta inválida.' });
    }

    var incomingProps = Array.isArray(payload.properties) ? payload.properties : [];
    var now = new Date();
    var dateStr = payload.dateStr || Utilities.formatDate(now, TIMEZONE, 'yyyy/MM/dd');
    var targetSheetName =
      payload.monthLabel ||
      MONTHS_PT[Number(Utilities.formatDate(now, TIMEZONE, 'M')) - 1] +
        ' ' +
        Utilities.formatDate(now, TIMEZONE, 'yyyy');

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var targetSheet = ss.getSheetByName(targetSheetName);
    var createdTab = false;

    // Indexar imóveis ativos enviados pelo servidor
    var activeByKey = {};
    var activeOrdered = [];
    for (var i = 0; i < incomingProps.length; i++) {
      var p = incomingProps[i] || {};
      var key = makePropKey(p.reference, p.url);
      if (!key || activeByKey[key]) continue;
      var item = {
        key: key,
        url: String(p.url || '').trim(),
        reference: String(p.reference || '').trim(),
        title: String(p.title || '').trim(),
      };
      activeByKey[key] = item;
      activeOrdered.push(item);
    }

    var finalRows = [];
    var seenKeys = {};
    var stats = {
      published: 0,
      maintained: 0,
      retired: 0,
      images: 0,
    };

    if (!targetSheet) {
      // --- NOVO MÊS: duplicar última aba como modelo e transitar imóveis ativos ---
      var allSheets = ss.getSheets();
      var prevSheet = allSheets[allSheets.length - 1];
      var prevRows = readSheetRows(prevSheet);

      targetSheet = prevSheet.copyTo(ss);
      targetSheet.setName(targetSheetName);
      ss.setActiveSheet(targetSheet);
      ss.moveActiveSheet(ss.getSheets().length);
      createdTab = true;

      // Limpar apenas o conteúdo (A2:G) preservando a Tabela, dropdowns, cores e H2 (=SUM(G:G))
      clearDataColumns(targetSheet);

      // 1. Imóveis que estavam ativos no mês anterior (Publicado ou Mantido)
      for (var r = 0; r < prevRows.length; r++) {
        var row = prevRows[r];
        if (row.tipo && row.tipo.toLowerCase() !== 'imóvel' && row.tipo.toLowerCase() !== 'imovel') {
          continue;
        }
        if (row.estado.toLowerCase() === 'retirado') {
          // Já foi retirado no mês anterior -> não transita para o novo mês
          continue;
        }

        var rowKey = findMatchingKey(row, activeByKey) || makePropKey(row.reference, row.url);
        if (!rowKey || seenKeys[rowKey]) continue;
        seenKeys[rowKey] = true;

        var activeMatch = activeByKey[rowKey];
        if (activeMatch) {
          // Continua ativo -> Mantido (0,00 €), mantém Data de início original
          finalRows.push([
            activeMatch.url || row.url,
            activeMatch.reference || row.reference,
            'Imóvel',
            'Mantido',
            row.startDate || dateStr,
            '',
            COST_MAINTAINED,
          ]);
          stats.maintained++;
        } else {
          // Saiu ou foi inativado -> Retirado (0,00 €), preenche Data de fim
          finalRows.push([
            row.url,
            row.reference,
            'Imóvel',
            'Retirado',
            row.startDate || dateStr,
            dateStr,
            COST_RETIRED,
          ]);
          stats.retired++;
        }
      }

      // 2. Novos imóveis que não estavam ativos no mês anterior -> Publicado (10,00 €)
      for (var a = 0; a < activeOrdered.length; a++) {
        var prop = activeOrdered[a];
        if (seenKeys[prop.key]) continue;
        seenKeys[prop.key] = true;
        finalRows.push([
          prop.url,
          prop.reference,
          'Imóvel',
          'Publicado',
          dateStr,
          '',
          COST_PUBLISHED,
        ]);
        stats.published++;
      }
    } else {
      // --- MÊS ATUAL JÁ EXISTE: atualizar estados mantendo datas e valores do mês ---
      var currentRows = readSheetRows(targetSheet);

      for (var c = 0; c < currentRows.length; c++) {
        var cur = currentRows[c];

        // Preservar linhas manuais (ex.: Tipo = "Imagem") sem alterar
        if (cur.tipo && cur.tipo.toLowerCase() !== 'imóvel' && cur.tipo.toLowerCase() !== 'imovel') {
          finalRows.push([
            cur.url,
            cur.reference,
            cur.tipo,
            cur.estado,
            cur.startDate,
            cur.endDate,
            cur.valor,
          ]);
          stats.images++;
          continue;
        }

        var curKey = findMatchingKey(cur, activeByKey) || makePropKey(cur.reference, cur.url);
        if (!curKey || seenKeys[curKey]) continue;
        seenKeys[curKey] = true;

        var stillActive = activeByKey[curKey];
        var wasPublishedThisMonth =
          cur.estado.toLowerCase() === 'publicado' || Number(cur.valor) >= COST_PUBLISHED;

        if (stillActive) {
          if (cur.estado.toLowerCase() === 'retirado') {
            // Reativado dentro do mesmo mês
            var restoredState = wasPublishedThisMonth ? 'Publicado' : 'Mantido';
            var restoredVal = wasPublishedThisMonth ? COST_PUBLISHED : COST_MAINTAINED;
            finalRows.push([
              stillActive.url || cur.url,
              stillActive.reference || cur.reference,
              'Imóvel',
              restoredState,
              cur.startDate || dateStr,
              '',
              restoredVal,
            ]);
            if (restoredState === 'Publicado') stats.published++;
            else stats.maintained++;
          } else {
            // Já estava Publicado ou Mantido -> conserva estado, data início e valor (alteração de preço sem custo)
            var keptState = cur.estado || 'Mantido';
            var keptVal = Number(cur.valor) || 0;
            finalRows.push([
              stillActive.url || cur.url,
              stillActive.reference || cur.reference,
              'Imóvel',
              keptState,
              cur.startDate || dateStr,
              '',
              keptVal,
            ]);
            if (keptState.toLowerCase() === 'publicado') stats.published++;
            else stats.maintained++;
          }
        } else {
          // Deixou de estar ativo -> Retirado
          var endDate =
            cur.estado.toLowerCase() === 'retirado' && cur.endDate ? cur.endDate : dateStr;
          // Se foi Publicado neste mesmo mês e retirado depois, mantém os 10,00 € desse mês
          var retiredVal = wasPublishedThisMonth ? COST_PUBLISHED : COST_RETIRED;
          finalRows.push([
            cur.url,
            cur.reference,
            'Imóvel',
            'Retirado',
            cur.startDate || dateStr,
            endDate,
            retiredVal,
          ]);
          stats.retired++;
        }
      }

      // 2. Novos imóveis adicionados entretanto neste mês -> Publicado (10,00 €)
      for (var n = 0; n < activeOrdered.length; n++) {
        var newProp = activeOrdered[n];
        if (seenKeys[newProp.key]) continue;
        seenKeys[newProp.key] = true;
        finalRows.push([
          newProp.url,
          newProp.reference,
          'Imóvel',
          'Publicado',
          dateStr,
          '',
          COST_PUBLISHED,
        ]);
        stats.published++;
      }

      clearDataColumns(targetSheet);
    }

    // Garantir linhas suficientes na folha
    var neededRows = finalRows.length + 1;
    if (neededRows > targetSheet.getMaxRows()) {
      targetSheet.insertRowsAfter(targetSheet.getMaxRows(), neededRows - targetSheet.getMaxRows());
    }

    if (finalRows.length > 0) {
      targetSheet.getRange(2, 1, finalRows.length, 7).setValues(finalRows);
    }

    // Garantir fórmula de Total em H2
    targetSheet.getRange('H2').setFormula('=SUM(G:G)');

    var totalValue = 0;
    for (var v = 0; v < finalRows.length; v++) {
      totalValue += Number(finalRows[v][6]) || 0;
    }

    return jsonResponse({
      ok: true,
      sheetName: targetSheetName,
      createdTab: createdTab,
      dateStr: dateStr,
      summary: {
        published: stats.published,
        maintained: stats.maintained,
        retired: stats.retired,
        totalRows: finalRows.length,
        totalValue: totalValue,
      },
    });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: err && err.message ? err.message : String(err),
    });
  } finally {
    lock.releaseLock();
  }
}

function readSheetRows(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  var values = sheet.getRange(2, 1, lastRow - 1, 7).getValues();
  var rows = [];

  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    var url = String(r[0] || '').trim();
    var reference = String(r[1] || '').trim();
    var tipo = String(r[2] || '').trim();
    var estado = String(r[3] || '').trim();
    if (!url && !reference) continue;

    rows.push({
      url: url,
      reference: reference,
      tipo: tipo || 'Imóvel',
      estado: estado || 'Mantido',
      startDate: formatSheetDate(r[4]),
      endDate: formatSheetDate(r[5]),
      valor: Number(r[6]) || 0,
    });
  }
  return rows;
}

function clearDataColumns(sheet) {
  var maxRows = sheet.getMaxRows();
  if (maxRows > 1) {
    sheet.getRange(2, 1, maxRows - 1, 7).clearContent();
  }
}

function formatSheetDate(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, TIMEZONE, 'yyyy/MM/dd');
  }
  return String(val).trim();
}

function normalizeUrl(url) {
  return String(url || '')
    .trim()
    .toLowerCase()
    .replace(/\/+$/, '');
}

function makePropKey(reference, url) {
  var ref = String(reference || '').trim().toUpperCase();
  if (ref) return 'REF:' + ref;
  var cleanUrl = normalizeUrl(url);
  if (cleanUrl) return 'URL:' + cleanUrl;
  return '';
}

function findMatchingKey(row, activeByKey) {
  var refKey = makePropKey(row.reference, '');
  if (refKey && activeByKey[refKey]) return refKey;

  var rowUrl = normalizeUrl(row.url);
  if (rowUrl) {
    for (var k in activeByKey) {
      if (Object.prototype.hasOwnProperty.call(activeByKey, k)) {
        if (normalizeUrl(activeByKey[k].url) === rowUrl) {
          return k;
        }
      }
    }
  }
  return '';
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
