(() => {
  const categories = {
    account: ['Account', 'الحساب'],
    support: ['Support', 'الدعم'],
    providers: ['Models and providers', 'النماذج والمزودون'],
    github: ['GitHub', 'GitHub'],
    billing: ['Subscription and billing', 'الاشتراك والفواتير'],
    preview: ['Workspace and preview', 'مساحة العمل والمعاينة'],
    packages: ['Preview library', 'مكتبة المعاينة'],
    platform: ['Platform', 'المنصة'],
  };
  const endpoint = '/api/notifications';
  let account, bell, panel, timer;
  const label = (en, ar) => lang === 'ar' ? ar : en;
  const element = (tag, content = '', className = '') => {
    const node = document.createElement(tag);
    node.textContent = content;
    node.className = className;
    return node;
  };
  function button(content, action) {
    const node = element('button', content, 'button ghost');
    node.type = 'button';
    node.onclick = action;
    return node;
  }

  function paint() {
    if (!bell) return;
    const total = account?.data?.unread_total || 0;
    const count = bell.querySelector('small');
    count.textContent = total > 99 ? '99+' : String(total);
    count.hidden = !total;
    bell.hidden = !account;
    bell.title = label('Notifications', 'الإشعارات');
    bell.setAttribute('aria-label', total ? bell.title + ' (' + total + ')' : bell.title);
  }

  async function refresh(state = account) {
    if (!state || state !== account || state.pending || state.saving || document.hidden) return;
    const request = new AbortController();
    state.pending = request;
    try {
      const result = await api(endpoint, {signal: request.signal});
      if (state !== account || request.signal.aborted) return;
      state.data = result;
      state.error = '';
      paint();
      render();
    } catch {
      if (state !== account || request.signal.aborted) return;
      state.error = label('Could not load notifications.', 'تعذر تحميل الإشعارات.');
      render();
    } finally {
      if (state.pending === request) state.pending = null;
    }
  }

  async function markRead(keys) {
    const state = account;
    if (!state || state.saving || !keys.length) return;
    state.pending?.abort();
    state.pending = null;
    state.saving = true;
    state.error = '';
    render();
    try {
      await api(endpoint + '/read', {method: 'POST', body: JSON.stringify({keys}),
        signal: state.session.signal});
      if (state !== account) return;
      state.saving = false;
      await refresh(state);
    } catch {
      if (state !== account) return;
      state.error = label('Could not save read status. Try again.', 'تعذر حفظ حالة القراءة. حاول مرة أخرى.');
    } finally {
      if (state === account) {
        state.saving = false;
        render();
      }
    }
  }

  function navigation(item) {
    const admin = ['admin', 'owner'].includes(account.role);
    if (item.category === 'platform') return () => page('landing');
    if (admin) {
      const views = {account: 'account', support: 'email', providers: 'policy',
        github: 'github', billing: 'billing', preview: 'projects', packages: 'libraries'};
      const target = {health: 'health', users: 'users'}[item.target];
      return async () => {
        await window.openAdminView(target || views[item.category]);
        if (item.category === 'support') {
          const folder = item.target === 'suggestion' ? 'adminMailSuggestions' : 'adminMailComplaints';
          document.getElementById(folder)?.click();
        }
        if (item.category === 'packages') {
          document.getElementById('previewPackageApprovals')?.scrollIntoView({block: 'start'});
        }
      };
    }
    const views = {account: 'account', support: 'support', providers: 'ai', github: 'github',
      billing: 'billing', preview: 'projects', packages: 'projects'};
    return () => window.openClientView(views[item.category]);
  }

  function render() {
    if (!panel?.dialog.open || !account) return;
    const {dialog, title, close, markAll, filter, status, list} = panel;
    dialog.dir = lang === 'ar' ? 'rtl' : 'ltr';
    title.textContent = label('Notifications', 'الإشعارات');
    close.setAttribute('aria-label', label('Close notifications', 'إغلاق الإشعارات'));
    markAll.textContent = label('Mark all as read', 'تحديد الكل كمقروء');
    filter.category.setAttribute('aria-label', label('Notification category', 'نوع الإشعار'));
    filter.status.setAttribute('aria-label', label('Read status', 'حالة القراءة'));
    const categoryOptions = [['', ['All categories', 'كل الأنواع']], ...Object.entries(categories)];
    const statusOptions = [['', ['All statuses', 'كل الحالات']], ['unread', ['Unread', 'غير مقروءة']],
      ['read', ['Read', 'مقروءة']]];
    for (const [select, options] of [[filter.category, categoryOptions], [filter.status, statusOptions]]) {
      const selected = select.value;
      select.replaceChildren(...options.map(([value, text]) => new Option(label(...text), value)));
      select.value = selected;
    }

    const {data, error, saving} = account;
    const entries = [...(data?.items || []), ...(data?.alerts || [])];
    const unread = entries.filter(item => item.unread);
    markAll.disabled = saving || !unread.length;
    markAll.onclick = () => markRead(unread.map(item => item.key));
    const visible = entries.filter(item =>
      (!filter.category.value || item.category === filter.category.value) &&
      (!filter.status.value || item.unread === (filter.status.value === 'unread')));
    visible.sort((a, b) => Number(!!b.priority) - Number(!!a.priority) ||
      Date.parse(b.created_at) - Date.parse(a.created_at));
    status.textContent = error || (data?.unavailable?.length ?
      label('Some notifications are temporarily unavailable.', 'بعض الإشعارات غير متاحة مؤقتًا.') :
      !data ? label('Loading…', 'جارٍ التحميل…') :
      !visible.length ? label('No matching notifications.', 'لا توجد إشعارات مطابقة.') : '');

    const focused = document.activeElement?.dataset.notificationAction;
    const rows = visible.map(item => {
      const row = element('article', '', 'gateway-notification-item' + (item.unread ? ' unread' : ''));
      const heading = label(item.title_en, item.title_ar);
      row.append(element('small', label(...categories[item.category])),
        element('strong', heading), element('small', new Date(item.created_at).toLocaleString(lang)));
      if (item.priority) row.append(element('small', label('Needs attention', 'يحتاج إلى متابعة')));
      if (item.details) {
        const {provider, models, model_count: count} = item.details;
        const details = element('p', provider + ' · ' + label(count + ' models', count + ' نموذج'));
        const names = element('bdi', models.join(', ') + (models.length < count ? ' …' : ''));
        details.append(element('br'), names);
        row.append(details);
      }
      const actions = element('div', '', 'gateway-notification-actions');
      const open = button(label('Open section', 'فتح القسم'), () => {
        dialog.close();
        Promise.resolve(navigation(item)()).catch(error => toast(error.message));
      });
      open.setAttribute('aria-label', open.textContent + ' · ' + heading);
      open.dataset.notificationAction = 'open:' + item.key;
      actions.append(open);
      if (item.unread) {
        const read = button(label('Mark as read', 'تحديد كمقروء'), () => markRead([item.key]));
        read.setAttribute('aria-label', read.textContent + ' · ' + heading);
        read.dataset.notificationAction = 'read:' + item.key;
        read.disabled = saving;
        actions.append(read);
      }
      row.append(actions);
      return row;
    });
    list.replaceChildren(...rows);
    if (focused) {
      const buttons = Array.from(list.querySelectorAll('button'));
      const replacement = buttons.find(node => node.dataset.notificationAction === focused && !node.disabled);
      (replacement || filter.status).focus({preventScroll: true});
    }
  }

  function openPanel() {
    if (!account) return;
    if (!panel) {
      const dialog = element('dialog', '', 'gateway-notification-dialog');
      const title = element('h2');
      title.id = 'gateway-notifications-title';
      dialog.setAttribute('aria-labelledby', title.id);
      const close = button('×', () => dialog.close());
      const header = element('header');
      header.append(title, close);
      const filter = {category: element('select'), status: element('select')};
      const controls = element('div', '', 'gateway-notification-actions');
      const markAll = button('');
      for (const field of Object.values(filter)) field.onchange = render;
      controls.append(filter.category, filter.status, markAll);
      const status = element('p', '', 'gateway-notification-status');
      status.setAttribute('role', 'status');
      const list = element('div', '', 'gateway-notification-list');
      dialog.append(header, controls, status, list);
      document.body.append(dialog);
      panel = {dialog, title, close, filter, markAll, status, list};
    }
    if (!panel.dialog.open) panel.dialog.showModal();
    render();
    void refresh();
  }

  window.syncGatewayNotifications = () => {
    const user = typeof currentUser === 'undefined' || currentUser?.role === 'guest' ? null : currentUser;
    if (user?.id !== account?.id || user?.role !== account?.role) {
      account?.pending?.abort();
      account?.session.abort();
      account = user?.id ? {id: user.id, role: user.role, session: new AbortController()} : undefined;
      panel?.dialog.remove();
      panel = undefined;
      clearInterval(timer);
      if (account) {
        timer = setInterval(refresh, 45000);
        void refresh();
      }
    }
    const host = document.querySelector('#workspacePage.active .project-bar') ||
      document.querySelector('#app-header .topbar-actions');
    if (host && !bell) {
      bell = element('button', '', 'icon gateway-notification-bell');
      bell.type = 'button';
      bell.innerHTML = '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>';
      bell.append(element('small'));
      bell.onclick = openPanel;
    }
    if (bell && host && bell.parentElement !== host) host.append(bell);
    paint();
    render();
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
  document.addEventListener('DOMContentLoaded', window.syncGatewayNotifications);
})();
