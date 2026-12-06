const { currentPeriod } = require('../whatsapp/commands');

const periods = ['diario', 'semanal', 'mensal', 'anual'];
const timeZone = 'America/Sao_Paulo';

async function totals(db, userId, period) {
  const dateFilter = period ? ' AND data >= $2::date AND data < $3::date' : '';
  const params = period ? [userId, period.start, period.endExclusive] : [userId];
  const { rows } = await db.query(`SELECT CAST(COALESCE(SUM(CASE WHEN tipo='receita' THEN valor ELSE 0 END),0) AS DECIMAL(30,2)) receitas,
    CAST(COALESCE(SUM(CASE WHEN tipo='despesa' THEN valor ELSE 0 END),0) AS DECIMAL(30,2)) despesas,
    CAST(COALESCE(SUM(CASE WHEN tipo='receita' THEN valor ELSE -valor END),0) AS DECIMAL(30,2)) saldo FROM movimentacoes WHERE usuario_id=$1${dateFilter}`, params);
  return rows[0];
}

function reportHandler(db, now = () => new Date()) {
  return async (req, res, next) => {
    const { periodo } = req.query;
    if (!periods.includes(periodo) || Object.keys(req.query).length !== 1) {
      return res.status(400).json({ erro: 'Informe apenas um período válido.' });
    }

    try {
      const period = currentPeriod(periodo, now(), timeZone);
      const values = await totals(db, req.usuario.id, period);
      return res.json({
        periodo, inicio: period.start, fim: period.through, fuso: timeZone, moeda: 'BRL', ...values,
      });
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = { periods, totals, reportHandler };
