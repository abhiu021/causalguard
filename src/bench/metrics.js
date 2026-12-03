'use strict';

function confusion(rows) {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (const row of rows) {
    const y = row.truth === 'malicious';
    const yhat = row.pred === 'investigate';
    if (y && yhat) {
      tp += 1;
    } else if (!y && yhat) {
      fp += 1;
    } else if (!y && !yhat) {
      tn += 1;
    } else {
      fn += 1;
    }
  }
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  const fpr = fp + tn ? fp / (fp + tn) : 0;
  return { tp, fp, tn, fn, precision, recall, f1, fpr, benignFalsePositives: fp };
}

function metrics(rows) {
  return confusion(rows);
}

function formatTable(byMethod) {
  const lines = [
    'method\tprecision\trecall\tf1\tfpr\tbenign_fp',
    '(n is small; metrics are descriptive, not statistical)',
  ];
  for (const [method, m] of Object.entries(byMethod)) {
    lines.push(
      `${method}\t${m.precision.toFixed(2)}\t${m.recall.toFixed(2)}\t${m.f1.toFixed(2)}\t${m.fpr.toFixed(2)}\t${m.benignFalsePositives}`,
    );
  }
  return lines.join('\n');
}

module.exports = { confusion, metrics, formatTable };
