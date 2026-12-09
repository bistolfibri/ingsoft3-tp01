import React, { useState, useEffect } from 'react';
import {
  fetchDashboard,
  createExpense,
  payExpense,
  deleteExpense,
  updateBudget
} from './services/api';
import {
  Wallet,
  PlusCircle,
  CheckCircle2,
  AlertCircle,
  Clock,
  Trash2,
  Calendar,
  X,
  CreditCard,
  Home,
  Zap,
  Tv,
  Layers,
  AlertTriangle,
  ArrowRight,
  Percent
} from 'lucide-react';

const CATEGORY_ICONS = {
  'home': Home,
  'zap': Zap,
  'credit-card': CreditCard,
  'tv': Tv,
  'wallet': Wallet
};

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

// Formateador numérico argentino con punto para miles (ej: 5.000, 50.000, 150.000)
const formatMoney = (val) => {
  const num = Math.round(Number(val) || 0);
  return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
};

// Estado vacío inicial: los datos reales (categorías, gastos, presupuesto) vienen SIEMPRE de la API/base de datos.
const EMPTY_DATA = {
  currentPeriodName: '',
  metrics: {
    budget: 0,
    totalFixedCommitted: 0,
    totalEventualCommitted: 0,
    totalCommitted: 0,
    totalPaid: 0,
    available: 0,
    percentage: 0,
    status: 'NORMAL'
  },
  categories: [],
  expenses: []
};

export default function App() {
  const [viewMode, setViewMode] = useState('welcome');
  const [data, setData] = useState(EMPTY_DATA);
  const [loadError, setLoadError] = useState(null);
  const [filter, setFilter] = useState('TODOS');
  const [loading, setLoading] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);
  const [showBudgetModal, setShowBudgetModal] = useState(false);
  const [selectedExpense, setSelectedExpense] = useState(null);

  // Fechas corrientes
  const todayObj = new Date();
  const yearPad = todayObj.getFullYear();
  const monthPad = String(todayObj.getMonth() + 1).padStart(2, '0');
  const dayPad = String(todayObj.getDate()).padStart(2, '0');
  const todayStr = `${yearPad}-${monthPad}-${dayPad}`;
  const currentPeriodYM = `${yearPad}-${monthPad}`; // ej: "2026-10"
  const currentMonthName = MONTH_NAMES[todayObj.getMonth()];
  const currentPeriodLabel = `${currentMonthName} ${yearPad}`;

  // Rango para Vencimientos, calculado a partir de HOY: 1 mes antes hasta 2 meses después.
  const allowedDueDatePeriods = Array.from({ length: 4 }, (_, i) => {
    const d = new Date(todayObj.getFullYear(), todayObj.getMonth() - 1 + i, 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    return { ym: `${y}-${m}`, label: `${MONTH_NAMES[d.getMonth()]} ${y}`, year: String(y), month: m };
  });
  const firstPeriodLabel = allowedDueDatePeriods[0].label;
  const lastPeriodLabel = allowedDueDatePeriods[allowedDueDatePeriods.length - 1].label;

  const [duePeriodIndex, setDuePeriodIndex] = useState(1); // el mes actual por defecto
  const [dueDayPart, setDueDayPart] = useState(dayPad);

  // Selector de fecha para el modal de pago (desde el día 1 del mes actual hasta HOY)
  const currentDayNum = todayObj.getDate();
  const allowedPayDays = Array.from({ length: currentDayNum }, (_, i) => String(i + 1).padStart(2, '0'));
  const [payDayPart, setPayDayPart] = useState(dayPad);

  const [formData, setFormData] = useState({
    title: '',
    category_id: '1',
    expense_type: 'FIJO',
    base_amount: '',
    estimated_amount: '',
    notes: '',
    installment_current: 1,
    installment_total: 3,
    has_interest: 'NO',
    interest_rate: '10',
    remember_next_month: 'YES'
  });

  const [payData, setPayData] = useState({
    actual_paid_amount: '',
    payment_date: todayStr,
    note: ''
  });

  const [newBudget, setNewBudget] = useState('');

  // Lógica Dinámica de Prioridades:
  // - Vencida o <= 3 días: ALTA (Rojo)
  // - 4 a 15 días: MEDIA (Amarillo)
  // - Más de 15 días: BAJA (Verde)
  const computeStatusAndPriority = (dueDateStr, isPaid) => {
    if (isPaid) return { status: 'PAGADO', priority: 'BAJA' };
    if (!dueDateStr) return { status: 'PENDIENTE', priority: 'MEDIA' };

    const parts = dueDateStr.split('T')[0].split('-');
    if (parts.length < 3) return { status: 'PENDIENTE', priority: 'MEDIA' };

    const dueY = parseInt(parts[0], 10);
    const dueM = parseInt(parts[1], 10) - 1;
    const dueD = parseInt(parts[2], 10);

    const due = new Date(dueY, dueM, dueD);
    const curr = new Date(todayObj.getFullYear(), todayObj.getMonth(), todayObj.getDate());

    if (curr > due) {
      return { status: 'VENCIDO', priority: 'ALTA' };
    }

    const diffTime = due.getTime() - curr.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays >= 0 && diffDays <= 3) {
      return { status: 'PROXIMO_VENCER', priority: 'ALTA' };
    }

    if (diffDays >= 4 && diffDays <= 15) {
      return { status: 'PENDIENTE', priority: 'MEDIA' };
    }

    return { status: 'PENDIENTE', priority: 'BAJA' };
  };

  // Recálculo de métricas filtrando ÚNICAMENTE las obligaciones del mes corriente o vencidos pasados
  const recalculateDataMetrics = (currentBudget, expensesList) => {
    const budgetNum = Number(currentBudget) || 0;
    const rawExpenses = Array.isArray(expensesList) ? expensesList : [];

    const expenses = rawExpenses.map(exp => {
      const { status: compStatus, priority: compPriority } = computeStatusAndPriority(exp.due_date, exp.status === 'PAGADO');
      return {
        ...exp,
        dynamic_status: compStatus,
        effective_priority: compPriority
      };
    });

    const currentPeriodExpenses = expenses.filter(e => {
      if (e.dynamic_status === 'VENCIDO') return true;
      if (e.due_date) {
        const expYM = e.due_date.substring(0, 7);
        return expYM === currentPeriodYM;
      }
      return false;
    });

    const fixed = currentPeriodExpenses.filter(e => e.expense_type === 'FIJO');
    const eventual = currentPeriodExpenses.filter(e => e.expense_type === 'EVENTUAL');

    const totalFixedCommitted = fixed.reduce((s, e) => {
      const amt = e.actual_paid_amount ? Number(e.actual_paid_amount) : Number(e.estimated_amount || 0);
      return s + amt;
    }, 0);

    const totalEventualCommitted = eventual.reduce((s, e) => {
      const amt = e.actual_paid_amount ? Number(e.actual_paid_amount) : Number(e.estimated_amount || 0);
      return s + amt;
    }, 0);

    const totalCommitted = totalFixedCommitted + totalEventualCommitted;

    const totalPaid = currentPeriodExpenses.reduce((s, e) => {
      if (e.dynamic_status === 'PAGADO' || e.status === 'PAGADO') {
        return s + Number(e.actual_paid_amount || e.estimated_amount || 0);
      }
      return s;
    }, 0);

    const available = budgetNum - totalCommitted;
    const percentage = budgetNum > 0 ? Math.round((totalCommitted / budgetNum) * 100) : 0;

    let status = 'NORMAL';
    if (percentage >= 100) status = 'EXCEDIDO';
    else if (percentage >= 80) status = 'ADVERTENCIA';

    return {
      budget: budgetNum,
      totalFixedCommitted,
      totalEventualCommitted,
      totalCommitted,
      totalPaid,
      available,
      percentage,
      status,
      processedExpenses: expenses
    };
  };

  const loadData = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const res = await fetchDashboard();
      const { processedExpenses, ...metrics } = recalculateDataMetrics(res.metrics?.budget || 0, res.expenses || []);
      setData({
        ...res,
        categories: res.categories || [],
        expenses: processedExpenses,
        metrics
      });
    } catch (err) {
      // Sin datos inventados: si la API falla, se informa el error.
      setLoadError(err.message || 'No se pudo conectar con el servidor');
      setData(EMPTY_DATA);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const safeExpenses = data?.expenses || EMPTY_DATA.expenses;
  const safeCategories = data?.categories || EMPTY_DATA.categories;
  const safeMetrics = data?.metrics || EMPTY_DATA.metrics;

  const currentViewableExpenses = safeExpenses.filter(e => {
    if (e.dynamic_status === 'VENCIDO') return true;
    if (e.due_date) {
      const expYM = e.due_date.substring(0, 7);
      return expYM === currentPeriodYM;
    }
    return false;
  });

  const selectedPeriodObj = allowedDueDatePeriods[duePeriodIndex] || allowedDueDatePeriods[1];
  // Si el día elegido no existe en ese mes (ej: 31 en noviembre), se usa el último día del mes.
  const lastDayOfSelectedMonth = new Date(Number(selectedPeriodObj.year), Number(selectedPeriodObj.month), 0).getDate();
  const safeDueDay = String(Math.min(Number(dueDayPart), lastDayOfSelectedMonth)).padStart(2, '0');
  const selectedDueDate = `${selectedPeriodObj.year}-${selectedPeriodObj.month}-${safeDueDay}`;

  // Cálculo de Cuotas con Interés sobre el Total:
  const isCuotaCategory = safeCategories.find(c => String(c.id) === String(formData.category_id))?.name === 'Cuota';

  const basePriceNum = Number(formData.base_amount) || 0;
  const interestRateNum = formData.has_interest === 'YES' ? (Number(formData.interest_rate) || 0) : 0;
  const totalPriceCalculated = Math.round(basePriceNum * (1 + (interestRateNum / 100)));
  const totalInstallmentCount = Math.max(1, Number(formData.installment_total) || 1);
  const calculatedInstallmentAmount = Math.round(totalPriceCalculated / totalInstallmentCount);

  const effectiveAmountToUse = isCuotaCategory
    ? calculatedInstallmentAmount
    : (Number(formData.estimated_amount) || 0);

  const isDuplicateTitle = safeExpenses.some(exp =>
    exp.title && exp.title.trim().toLowerCase() === formData.title.trim().toLowerCase()
  );

  const isTitleValid = formData.title.trim().length > 0 && !isDuplicateTitle;
  const isAmountValid = isCuotaCategory ? basePriceNum > 0 : Number(formData.estimated_amount) > 0;
  const isFormValid = isTitleValid && isAmountValid;

  const simulatedCommitted = (safeMetrics.totalCommitted || 0) + effectiveAmountToUse;
  const simulatedPercentage = (safeMetrics.budget || 520000) > 0
    ? Math.min(100, Math.round((simulatedCommitted / safeMetrics.budget) * 100))
    : 100;

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (!isFormValid) return;

    let titleText = formData.title.trim();

    if (isCuotaCategory && !titleText.includes('Cuota')) {
      titleText = `${titleText} (Cuota ${formData.installment_current}/${formData.installment_total})`;
    }

    // Se arma la lista de obligaciones a guardar. Ninguna se muestra hasta que el backend
    // confirme que se guardó: la pantalla siempre refleja lo que hay en la base de datos.
    const toCreate = [{
      title: titleText,
      category_id: Number(formData.category_id),
      expense_type: isCuotaCategory ? 'EVENTUAL' : (formData.expense_type === 'EVENTUAL' ? 'EVENTUAL' : 'FIJO'),
      estimated_amount: effectiveAmountToUse,
      due_date: selectedDueDate,
      notes: isCuotaCategory
        ? `Precio total: $${formatMoney(totalPriceCalculated)} (${formData.installment_total} cuotas de $${formatMoney(calculatedInstallmentAmount)})`
        : (formData.notes || '')
    }];

    // Fecha del mes siguiente (mismo día)
    const [dYear, dMonth, dDay] = selectedDueDate.split('-');
    let nextYear = parseInt(dYear, 10);
    let nextMonth = parseInt(dMonth, 10) + 1;
    if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
    const lastDayOfNextMonth = new Date(nextYear, nextMonth, 0).getDate();
    const nextDay = String(Math.min(parseInt(dDay, 10), lastDayOfNextMonth)).padStart(2, '0');
    const nextDueDateStr = `${nextYear}-${String(nextMonth).padStart(2, '0')}-${nextDay}`;

    if (isCuotaCategory && Number(formData.installment_current) < Number(formData.installment_total)) {
      const nextNum = Number(formData.installment_current) + 1;
      const totalNum = Number(formData.installment_total);
      const cleanBaseConcept = formData.title.trim().replace(/\s*\(Cuota \d+\/\d+\)/, '');

      toCreate.push({
        title: `${cleanBaseConcept} (Cuota ${nextNum}/${totalNum})`,
        category_id: Number(formData.category_id),
        expense_type: 'EVENTUAL',
        estimated_amount: calculatedInstallmentAmount,
        due_date: nextDueDateStr,
        notes: `Programado para el mes correspondiente ($${formatMoney(calculatedInstallmentAmount)})`
      });
    }

    if (!isCuotaCategory && formData.expense_type === 'FIJO' && formData.remember_next_month === 'YES') {
      const nextMonthName = MONTH_NAMES[nextMonth - 1];
      toCreate.push({
        title: `${formData.title.trim()} (${nextMonthName})`,
        category_id: Number(formData.category_id),
        expense_type: 'FIJO',
        estimated_amount: Number(formData.estimated_amount),
        due_date: nextDueDateStr,
        notes: `Recordatorio automático para ${nextMonthName} (monto editable)`
      });
    }

    try {
      for (const item of toCreate) {
        await createExpense(item);
      }
    } catch (err) {
      alert(`No se pudo guardar la obligación: ${err.message}`);
      await loadData();
      return;
    }

    setShowAddModal(false);
    setFormData({
      title: '',
      category_id: '1',
      expense_type: 'FIJO',
      base_amount: '',
      estimated_amount: '',
      notes: '',
      installment_current: 1,
      installment_total: 3,
      has_interest: 'NO',
      interest_rate: '10',
      remember_next_month: 'YES'
    });
    await loadData();
  };

  // Comparación inteligente de fecha efectiva de pago vs fecha de vencimiento
  const selectedPayDateStr = `${yearPad}-${monthPad}-${payDayPart}`;
  const selectedExpenseDueDateStr = selectedExpense?.due_date ? selectedExpense.due_date.substring(0, 10) : selectedPayDateStr;
  const isPaidOnTime = selectedPayDateStr <= selectedExpenseDueDateStr;

  const handlePaySubmit = async (e) => {
    e.preventDefault();
    if (!selectedExpense) return;

    // Si pagó a término (payment_date <= due_date), se abona el monto exacto sin recargo
    const paidAmt = isPaidOnTime
      ? selectedExpense.estimated_amount
      : (Number(payData.actual_paid_amount) || selectedExpense.estimated_amount);

    try {
      const res = await payExpense(selectedExpense.id, { ...payData, actual_paid_amount: paidAmt, payment_date: selectedPayDateStr });
      if (res && res.surchargeAmount > 0) {
        alert(`ℹ️ Pago registrado con recargo por mora: +$${formatMoney(res.surchargeAmount)}. Este recargo se descontó de tu saldo libre.`);
      }
    } catch (err) {
      alert(`No se pudo registrar el pago: ${err.message}`);
    }

    setShowPayModal(false);
    setSelectedExpense(null);
    await loadData();
  };

  const handleUpdateBudget = async (e) => {
    e.preventDefault();
    const amount = Number(newBudget);
    if (isNaN(amount) || amount <= 0) return;

    try {
      await updateBudget(amount);
    } catch (err) {
      alert(`No se pudo actualizar el presupuesto: ${err.message}`);
    }

    setShowBudgetModal(false);
    await loadData();
  };

  const handleDelete = async (id) => {
    if (!window.confirm('¿Seguro de eliminar esta obligación?')) return;

    try {
      await deleteExpense(id);
    } catch (err) {
      alert(`No se pudo eliminar: ${err.message}`);
    }
    await loadData();
  };

  const filteredExpenses = currentViewableExpenses.filter(exp => {
    if (filter === 'TODOS') return true;
    if (filter === 'FIJO') return exp.expense_type === 'FIJO';
    if (filter === 'EVENTUAL') return exp.expense_type === 'EVENTUAL';
    if (filter === 'PENDIENTE') return exp.dynamic_status === 'PENDIENTE' || exp.dynamic_status === 'PROXIMO_VENCER';
    if (filter === 'PAGADO') return exp.dynamic_status === 'PAGADO';
    if (filter === 'VENCIDO') return exp.dynamic_status === 'VENCIDO';
    return true;
  });

  const formatDateLabel = (dateStr) => {
    if (!dateStr) return 'Sin fecha';
    const parts = dateStr.split('T')[0].split('-');
    if (parts.length < 3) return dateStr;
    const [year, month, day] = parts;
    const monthNames = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
    const mIdx = parseInt(month, 10) - 1;
    return `Vence ${day} de ${monthNames[mIdx] || month} de ${year}`;
  };

  const getStatusBadge = (status) => {
    switch (status) {
      case 'PAGADO':
        return <span className="status-badge status-PAGADO"><CheckCircle2 size={13} /> PAGADO</span>;
      case 'VENCIDO':
        return <span className="status-badge status-VENCIDO"><AlertCircle size={13} /> VENCIDO</span>;
      case 'PROXIMO_VENCER':
        return <span className="status-badge status-PROXIMO_VENCER"><Clock size={13} /> PRÓXIMO</span>;
      default:
        return <span className="status-badge status-PENDIENTE"><Clock size={13} /> PENDIENTE</span>;
    }
  };

  const getBarColor = (perc) => {
    if (perc >= 100) return 'var(--accent-danger)';
    if (perc >= 80) return 'var(--accent-amber)';
    return 'var(--accent-sage)';
  };

  const currentInstallmentOptions = Array.from(
    { length: Number(formData.installment_total) || 1 },
    (_, i) => i + 1
  );

  // 1. Pantalla de Bienvenida Simplificada
  if (viewMode === 'welcome') {
    return (
      <div className="container" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '85vh' }}>
        <div className="modal-content" style={{ maxWidth: '500px', padding: '40px 32px', textAlign: 'center', boxShadow: 'var(--shadow-lg)' }}>
          <div className="brand-icon" style={{ width: '60px', height: '60px', margin: '0 auto 16px', borderRadius: '16px' }}>
            <Wallet size={32} />
          </div>

          <h1 style={{ fontSize: '2.1rem', fontWeight: '800', color: 'var(--text-primary)', marginBottom: '4px' }}>
            FinFix
          </h1>
          <p style={{ fontSize: '0.95rem', fontWeight: '600', color: 'var(--text-secondary)', marginBottom: '20px' }}>
            Control de Gastos Mensuales: sabé qué pagás y cuándo vence
          </p>

          <div style={{ background: 'var(--bg-subtle)', padding: '12px 18px', borderRadius: '999px', display: 'inline-block', marginBottom: '28px', border: '1px solid var(--border-color)' }}>
            <span style={{ fontSize: '0.85rem', fontWeight: '700', color: 'var(--accent-navy)' }}>
              Período: {data?.currentPeriodName || currentPeriodLabel}
            </span>
          </div>

          <button
            className="btn-primary"
            onClick={() => setViewMode('dashboard')}
            style={{ width: '100%', justifyContent: 'center', padding: '14px 24px', fontSize: '1rem' }}
          >
            <span>Ver Mis Gastos y Obligaciones</span>
            <ArrowRight size={18} />
          </button>
        </div>
      </div>
    );
  }

  // 2. Pantalla Principal Dashboard
  return (
    <div className="container">
      <header className="app-header">
        <div className="brand" onClick={() => setViewMode('welcome')} style={{ cursor: 'pointer' }} title="Volver al Inicio">
          <div className="brand-icon">
            <Wallet size={24} />
          </div>
          <div className="brand-title">
            <h1>
              FinFix
              <span className="period-pill">{data?.currentPeriodName || currentPeriodLabel}</span>
            </h1>
            <p>Control de Gastos Mensuales: sabé qué pagás y cuándo vence · v10</p>
          </div>
        </div>

        <button className="btn-primary" onClick={() => setShowAddModal(true)}>
          <PlusCircle size={18} />
          Agregar Obligación
        </button>
      </header>

      {/* Primary Metrics Row */}
      <div className="metrics-overview">
        <div className="metric-card interactive" onClick={() => { setNewBudget(safeMetrics.budget); setShowBudgetModal(true); }}>
          <div className="metric-header">
            <span>Presupuesto Mensual</span>
            <Wallet size={18} color="var(--accent-navy)" />
          </div>
          <div className="metric-value">${formatMoney(safeMetrics.budget)}</div>
          <div className="metric-sub">Haz clic para modificar objetivo</div>
        </div>

        <div className="metric-card">
          <div className="metric-header">
            <span>Comprometido Total</span>
            <Clock size={18} color="var(--accent-amber)" />
          </div>
          <div className="metric-value">${formatMoney(safeMetrics.totalCommitted)}</div>
          <div className="health-bar-container">
            <div className="health-bar-track">
              <div
                className="health-bar-fill"
                style={{
                  width: `${Math.min(100, safeMetrics.percentage || 0)}%`,
                  backgroundColor: getBarColor(safeMetrics.percentage || 0)
                }}
              />
            </div>
            <div className="metric-sub" style={{ marginTop: '4px' }}>
              {safeMetrics.percentage || 0}% del presupuesto asignado
            </div>
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-header">
            <span>Pagado a la Fecha</span>
            <CheckCircle2 size={18} color="var(--accent-sage)" />
          </div>
          <div className="metric-value">${formatMoney(safeMetrics.totalPaid)}</div>
          <div className="metric-sub">{currentViewableExpenses.filter(e => e.dynamic_status === 'PAGADO' || e.status === 'PAGADO').length} obligaciones liquidadas</div>
        </div>

        <div className="metric-card">
          <div className="metric-header">
            <span>Saldo Libre Disponible</span>
            <AlertCircle size={18} color={(safeMetrics.available || 0) >= 0 ? "var(--accent-sage)" : "var(--accent-danger)"} />
          </div>
          <div className="metric-value" style={{ color: (safeMetrics.available || 0) >= 0 ? 'var(--text-primary)' : 'var(--accent-danger)' }}>
            ${formatMoney(safeMetrics.available)}
          </div>
          <div className="metric-sub">Estado: <strong>{safeMetrics.status || 'NORMAL'}</strong></div>
        </div>
      </div>

      {/* Breakdown: Gastos Fijos vs Eventuales */}
      <div className="breakdown-row">
        <div className="breakdown-box">
          <h4>
            <span>Gastos Fijos</span>
            <span style={{ color: '#3730A3' }}>${formatMoney(safeMetrics.totalFixedCommitted)}</span>
          </h4>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Alquiler, expensas y servicios indispensables.</p>
        </div>

        <div className="breakdown-box">
          <h4>
            <span>Eventuales</span>
            <span style={{ color: '#6B21A8' }}>${formatMoney(safeMetrics.totalEventualCommitted)}</span>
          </h4>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Compras en cuotas, tarjetas o entretenimientos.</p>
        </div>
      </div>

      {/* Actions & Filters */}
      <div className="actions-bar">
        <div className="filters-group">
          {[
            { id: 'TODOS', label: 'Todos' },
            { id: 'FIJO', label: 'Solo Fijos' },
            { id: 'EVENTUAL', label: 'Eventuales' },
            { id: 'PENDIENTE', label: 'Pendientes' },
            { id: 'PAGADO', label: 'Pagados' },
            { id: 'VENCIDO', label: 'Vencidos' }
          ].map((f) => (
            <button
              key={f.id}
              className={`filter-btn ${filter === f.id ? 'active' : ''}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
          {filteredExpenses.length} obligaciones registradas en el período
        </div>
      </div>

      {/* Expenses List */}
      {loadError && (
        <div role="alert" style={{ textAlign: 'center', padding: '16px', marginBottom: '16px', color: '#B91C1C', background: '#FEF2F2', borderRadius: 'var(--radius-md)', border: '1px solid #FECACA' }}>
          No se pudieron cargar los datos del servidor: {loadError}
        </div>
      )}

      <div className="expenses-list">
        {loading ? (
          <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-secondary)' }}>
            Cargando obligaciones...
          </div>
        ) : filteredExpenses.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-secondary)', background: 'var(--bg-surface)', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            No hay obligaciones en este filtro para el período corriente ({currentPeriodLabel}).
          </div>
        ) : (
          filteredExpenses.map((exp) => {
            const IconComp = CATEGORY_ICONS[exp.category_icon] || Layers;
            const effectivePrio = exp.effective_priority || exp.priority || 'MEDIA';

            return (
              <div key={exp.id} className="expense-item">
                <div className="expense-info">
                  <div className="category-icon-badge">
                    <IconComp size={20} />
                  </div>
                  <div className="expense-details">
                    <h3>{exp.title}</h3>
                    <div className="expense-meta" style={{ gap: '16px' }}>
                      <span>Categoría: {exp.category_name || 'General'}</span>
                      <span>{formatDateLabel(exp.due_date)}</span>

                      {/* Texto directo de prioridad coloreado sin recuadro */}
                      <span className={`prio-text prio-text-${effectivePrio}`}>
                        Prioridad {effectivePrio.toLowerCase()}
                      </span>

                      {exp.notes && (
                        <span style={{ fontStyle: 'italic', color: 'var(--text-muted)' }}>"{exp.notes}"</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="expense-actions">
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: '800', fontSize: '1.1rem', color: 'var(--text-primary)' }}>
                      ${formatMoney(exp.estimated_amount)}
                    </div>
                    {exp.actual_paid_amount && (
                      <div style={{ fontSize: '0.75rem', color: 'var(--accent-sage)', fontWeight: '600' }}>
                        Abonado: ${formatMoney(exp.actual_paid_amount)}
                      </div>
                    )}
                  </div>

                  {getStatusBadge(exp.dynamic_status)}

                  {exp.dynamic_status !== 'PAGADO' && (
                    <button
                      className="btn-pay"
                      onClick={() => {
                        setSelectedExpense(exp);
                        setPayData({
                          actual_paid_amount: exp.estimated_amount,
                          payment_date: todayStr,
                          note: 'Pago registrado'
                        });
                        setPayDayPart(dayPad);
                        setShowPayModal(true);
                      }}
                    >
                      Pagar
                    </button>
                  )}

                  <button className="btn-delete" onClick={() => handleDelete(exp.id)} title="Eliminar">
                    <Trash2 size={18} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Modal Agregar Gasto */}
      {showAddModal && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h2>Agregar Obligación de Pago</h2>
              <button className="btn-close" onClick={() => setShowAddModal(false)}><X size={20} /></button>
            </div>
            <form onSubmit={handleAddSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div className="form-group">
                <label>Concepto *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Ej: Alquiler, Expensas, Remera"
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  required
                />
                {isDuplicateTitle && (
                  <span className="validation-hint" style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <AlertTriangle size={14} /> Ya existe una obligación con este nombre. Utiliza un concepto distinto.
                  </span>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div className="form-group">
                  <label>Tipo de Gasto</label>
                  <select
                    className="form-input"
                    value={formData.expense_type}
                    onChange={(e) => setFormData({ ...formData, expense_type: e.target.value })}
                  >
                    <option value="FIJO">Gasto Fijo</option>
                    <option value="EVENTUAL">Eventual</option>
                  </select>
                </div>

                <div className="form-group">
                  <label>Categoría</label>
                  <select
                    className="form-input"
                    value={formData.category_id}
                    onChange={(e) => {
                      const newCatId = e.target.value;
                      const selectedCat = safeCategories.find(c => String(c.id) === String(newCatId));
                      setFormData({
                        ...formData,
                        category_id: newCatId,
                        expense_type: selectedCat?.name === 'Cuota' ? 'EVENTUAL' : formData.expense_type
                      });
                    }}
                  >
                    {safeCategories.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Lógica de Gasto Fijo Recurrente */}
              {!isCuotaCategory && formData.expense_type === 'FIJO' && (
                <div className="form-group" style={{ background: 'var(--bg-subtle)', padding: '10px 14px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={formData.remember_next_month === 'YES'}
                      onChange={(e) => setFormData({ ...formData, remember_next_month: e.target.checked ? 'YES' : 'NO' })}
                    />
                    <span>Recordar este gasto fijo automáticamente para el próximo mes (no figurará en {currentMonthName})</span>
                  </label>
                </div>
              )}

              {/* Lógica de Cuotas con Interés sobre el Total */}
              {isCuotaCategory && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', background: 'var(--bg-subtle)', padding: '14px', borderRadius: '10px', border: '1px solid var(--border-color)' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div className="form-group">
                      <label>Precio Total del Producto ($) *</label>
                      <input
                        type="number"
                        min="1"
                        className="form-input"
                        placeholder="Ej: 150000"
                        value={formData.base_amount}
                        onChange={(e) => setFormData({ ...formData, base_amount: e.target.value })}
                        required
                      />
                    </div>

                    <div className="form-group">
                      <label>Cantidad Total de Cuotas</label>
                      <select
                        className="form-input"
                        value={formData.installment_total}
                        onChange={(e) => {
                          const newTotal = Number(e.target.value);
                          setFormData({
                            ...formData,
                            installment_total: newTotal,
                            installment_current: Math.min(formData.installment_current, newTotal)
                          });
                        }}
                      >
                        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(n => (
                          <option key={n} value={n}>{n} {n === 1 ? 'cuota' : 'cuotas'}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div className="form-group">
                      <label>Cuota Actual que Abonás</label>
                      <select
                        className="form-input"
                        value={formData.installment_current}
                        onChange={(e) => setFormData({ ...formData, installment_current: Number(e.target.value) })}
                      >
                        {currentInstallmentOptions.map(n => (
                          <option key={n} value={n}>Cuota {n} de {formData.installment_total}</option>
                        ))}
                      </select>
                    </div>

                    <div className="form-group">
                      <label>Interés en la Compra</label>
                      <select
                        className="form-input"
                        value={formData.has_interest}
                        onChange={(e) => setFormData({ ...formData, has_interest: e.target.value })}
                      >
                        <option value="NO">Sin Interés (0%)</option>
                        <option value="YES">Con Recargo de Interés</option>
                      </select>
                    </div>
                  </div>

                  {formData.has_interest === 'YES' && (
                    <div className="form-group">
                      <label>% Interés Total Aplicado</label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <input
                          type="number"
                          min="0.1"
                          step="0.1"
                          className="form-input"
                          placeholder="Ej: 10"
                          value={formData.interest_rate}
                          onChange={(e) => setFormData({ ...formData, interest_rate: e.target.value })}
                          required
                        />
                        <Percent size={18} color="var(--text-secondary)" />
                      </div>
                    </div>
                  )}

                  {basePriceNum > 0 && (
                    <div style={{ background: '#FFFFFF', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--border-color)', fontSize: '0.8rem', color: 'var(--text-primary)' }}>
                      <div>Precio Final con Interés: <strong>${formatMoney(totalPriceCalculated)}</strong></div>
                      <div>Valor de cada Cuota (1/{totalInstallmentCount}): <strong>${formatMoney(calculatedInstallmentAmount)}</strong></div>
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                {!isCuotaCategory && (
                  <div className="form-group">
                    <label>Monto ($) *</label>
                    <input
                      type="number"
                      min="1"
                      className="form-input"
                      placeholder="Ej: 45000"
                      value={formData.estimated_amount}
                      onChange={(e) => setFormData({ ...formData, estimated_amount: e.target.value })}
                      required
                    />
                  </div>
                )}

                <div className="form-group" style={{ gridColumn: isCuotaCategory ? 'span 2' : 'span 1' }}>
                  <label>Fecha de Vencimiento *</label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1.8fr 1fr', gap: '6px' }}>
                    <select
                      className="form-input"
                      value={duePeriodIndex}
                      onChange={(e) => setDuePeriodIndex(Number(e.target.value))}
                    >
                      {allowedDueDatePeriods.map((p, idx) => (
                        <option key={p.ym} value={idx}>{p.label}</option>
                      ))}
                    </select>

                    <select
                      className="form-input"
                      value={dueDayPart}
                      onChange={(e) => setDueDayPart(e.target.value)}
                    >
                      {Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, '0')).map(d => (
                        <option key={d} value={d}>Día {d}</option>
                      ))}
                    </select>
                  </div>
                  <span style={{ fontSize: '0.725rem', color: 'var(--text-secondary)' }}>
                    Rango: 1 mes antes ({firstPeriodLabel}) hasta 2 meses después ({lastPeriodLabel})
                  </span>
                </div>
              </div>

              <div className="form-group">
                <label>Notas Adicionales</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Ej: Pago antes del día 10"
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                />
              </div>

              <div style={{ background: 'var(--bg-subtle)', padding: '12px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                  Impacto estimado en el presupuesto:
                </div>
                <div className="health-bar-track">
                  <div
                    className="health-bar-fill"
                    style={{ width: `${simulatedPercentage}%`, backgroundColor: getBarColor(simulatedPercentage) }}
                  />
                </div>
                <div style={{ fontSize: '0.75rem', marginTop: '4px', textAlign: 'right', color: 'var(--text-secondary)' }}>
                  Comprometido proyectado: {simulatedPercentage}%
                </div>
              </div>

              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={() => setShowAddModal(false)}>Cancelar</button>
                <button type="submit" className="btn-primary" disabled={!isFormValid}>Guardar Obligación</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Registrar Pago con Regla Inteligente de Pago A Término vs Con Mora */}
      {showPayModal && selectedExpense && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h2>Registrar Pago — {selectedExpense.title}</h2>
              <button className="btn-close" onClick={() => setShowPayModal(false)}><X size={20} /></button>
            </div>
            <form onSubmit={handlePaySubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div className="form-group">
                <label>Fecha Efectiva de Pago *</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1.8fr 1fr', gap: '6px' }}>
                  <select className="form-input" disabled>
                    <option>{currentPeriodLabel}</option>
                  </select>
                  <select
                    className="form-input"
                    value={payDayPart}
                    onChange={(e) => setPayDayPart(e.target.value)}
                  >
                    {allowedPayDays.map(d => (
                      <option key={d} value={d}>Día {d}</option>
                    ))}
                  </select>
                </div>
                <span style={{ fontSize: '0.725rem', color: 'var(--text-secondary)' }}>
                  Permitido: Desde el 01/{monthPad}/{yearPad} hasta el día de HOY ({todayStr})
                </span>
              </div>

              <div className="form-group">
                <label>Monto a Abonar ($)</label>
                <input
                  type="number"
                  className="form-input"
                  value={isPaidOnTime ? selectedExpense.estimated_amount : payData.actual_paid_amount}
                  onChange={(e) => setPayData({ ...payData, actual_paid_amount: e.target.value })}
                  disabled={isPaidOnTime}
                  required
                />
                {isPaidOnTime ? (
                  <span className="validation-hint" style={{ color: 'var(--accent-sage)', fontWeight: '600' }}>
                    ℹ️ El pago fue realizado el {payDayPart}/{monthPad}/{yearPad} (a término en o antes del vencimiento). Se abona la tarifa fijada (${formatMoney(selectedExpense.estimated_amount)}) sin recargo.
                  </span>
                ) : Number(payData.actual_paid_amount) > selectedExpense.estimated_amount ? (
                  <span className="validation-hint" style={{ color: 'var(--accent-amber)' }}>
                    ⚠️ Pago realizado después del vencimiento ({formatDateLabel(selectedExpense.due_date)}). Incluye recargo por mora (+${formatMoney(Number(payData.actual_paid_amount) - selectedExpense.estimated_amount)}), el cual se descontará de tu saldo libre.
                  </span>
                ) : Number(payData.actual_paid_amount) < selectedExpense.estimated_amount ? (
                  <span className="validation-hint">
                    ❌ No se permite abonar un monto menor al total adeudado (${formatMoney(selectedExpense.estimated_amount)}).
                  </span>
                ) : null}
              </div>

              <div className="form-group">
                <label>Comprobante / Observaciones</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Ej: Transferencia Banco N° 89123"
                  value={payData.note}
                  onChange={(e) => setPayData({ ...payData, note: e.target.value })}
                />
              </div>

              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={() => setShowPayModal(false)}>Cancelar</button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={!isPaidOnTime && Number(payData.actual_paid_amount) < selectedExpense.estimated_amount}
                >
                  Confirmar Pago
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Presupuesto */}
      {showBudgetModal && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h2>Ajustar Presupuesto Mensual</h2>
              <button className="btn-close" onClick={() => setShowBudgetModal(false)}><X size={20} /></button>
            </div>
            <form onSubmit={handleUpdateBudget} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div className="form-group">
                <label>Nuevo Presupuesto Total ($)</label>
                <input
                  type="number"
                  className="form-input"
                  value={newBudget}
                  onChange={(e) => setNewBudget(e.target.value)}
                  required
                />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={() => setShowBudgetModal(false)}>Cancelar</button>
                <button type="submit" className="btn-primary">Guardar Presupuesto</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
