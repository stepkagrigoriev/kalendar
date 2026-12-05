'use strict';

const $ = (selector) => document.querySelector(selector);

class ApiError extends Error {
    constructor(status, problem) {
        super(problem?.title || `Ошибка ${status}`);
        this.status = status;
        this.errors = problem?.errors || {};
    }
}

async function api(method, path, body) {
    const headers = {};
    const token = localStorage.getItem('token');
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (response.status === 401 && token) {
        localStorage.removeItem('token');
        showAuth();
    }
    if (response.status === 204) return null;
    const payload = response.headers.get('Content-Type')?.includes('json') ? await response.json() : null;
    if (!response.ok) throw new ApiError(response.status, payload);
    return payload;
}

function showAuth() {
    $('#auth').hidden = false;
    $('#app').hidden = true;
    $('#user').hidden = true;
    disconnectHub();
}

const rules = {
    username: (value) => value.trim().length === 0 ? 'Укажите имя пользователя.'
        : value.trim().length > 50 ? `Слишком длинное: ${value.trim().length} из 50 символов.`
        : /\s/.test(value.trim()) ? 'Без пробелов.' : '',
    password: (value) => value.length < 8 ? `Минимум 8 символов, сейчас ${value.length}.`
        : value.length > 128 ? `Слишком длинный: ${value.length} из 128 символов.` : '',
    name: (value) => value.trim().length === 0 ? 'Укажите название списка.'
        : value.trim().length > 100 ? `Слишком длинное: ${value.trim().length} из 100 символов.` : '',
    title: (value) => value.trim().length === 0 ? 'Укажите название задачи.'
        : value.trim().length > 200 ? `Слишком длинное: ${value.trim().length} из 200 символов.` : '',
    description: (value) => value.length > 5000 ? `Слишком длинное: ${value.length} из 5000 символов.` : '',
    tags: (value) => {
        const tags = value.split(',').map((tag) => tag.trim()).filter(Boolean);
        if (tags.length > 20) return `Слишком много тегов: ${tags.length} из 20.`;
        const long = tags.find((tag) => tag.length > 50);
        return long ? `Тег «${long.slice(0, 20)}…» длиннее 50 символов.` : '';
    }
};

const hints = {
    username: 'До 50 символов без пробелов',
    password: 'От 8 до 128 символов',
    name: 'От 1 до 100 символов, без повторов',
    title: 'От 1 до 200 символов',
    description: 'До 5000 символов',
    tags: 'До 20 тегов по 50 символов, через запятую',
    reminder: 'Сработает, пока задача открыта',
    startAt: 'Для задачи на несколько дней, только вместе со сроком',
    recurrence: 'Нужен срок, интервал от 1 до 365, для недель - хотя бы один день'
};

function hint(form, field, message) {
    const target = form.querySelector(`[data-for="${field}"]`) ?? form.querySelector('[data-for=body]');
    target.textContent = message || hints[field] || '';
    target.classList.toggle('error', Boolean(message));
    form.elements[field]?.classList.toggle('invalid', Boolean(message));
}

function validate(form) {
    let valid = true;
    for (const element of form.querySelectorAll('[data-for]')) {
        const field = element.dataset.for;
        const input = form.elements[field];
        const message = field === 'recurrence' ? recurrenceRule(form) : field === 'startAt' ? startRule(form)
            : rules[field] && input ? rules[field](input.value) : '';
        hint(form, field, message);
        if (message) valid = false;
    }
    return valid;
}

function recurrenceRule(form) {
    if (!form.repeat.checked) return '';
    const interval = Number(form.interval.value);
    if (!form.dueAt.value) return 'Для повторения укажите срок задачи.';
    if (!Number.isInteger(interval) || interval < 1 || interval > 365) return 'Интервал — целое число от 1 до 365.';
    if (form.frequency.value === 'weekly' && !form.querySelector('[name=daysOfWeek]:checked')) return 'Выберите хотя бы один день недели.';
    if (form.endAt.value && new Date(form.endAt.value) < new Date(form.dueAt.value)) return 'Окончание не раньше срока задачи.';
    return '';
}

function startRule(form) {
    if (!form.startAt.value) return '';
    if (!form.dueAt.value) return 'Начало задаётся только вместе со сроком.';
    if (new Date(form.startAt.value) > new Date(form.dueAt.value)) return 'Начало не позже срока.';
    return '';
}

function showErrors(form, exception) {
    validate(form);
    const entries = Object.entries(exception.errors);
    if (entries.length === 0) hint(form, 'body', exception.message);
    for (const [field, messages] of entries) hint(form, field, messages.join(' '));
}

function resetHints(form) {
    for (const element of form.querySelectorAll('[data-for]')) hint(form, element.dataset.for, '');
}

function liveValidation(form) {
    form.addEventListener('input', (event) => {
        const field = event.target.name;
        if (rules[field]) hint(form, field, rules[field](event.target.value));
        if (form.repeat) hint(form, 'recurrence', recurrenceRule(form));
        if (form.startAt) hint(form, 'startAt', startRule(form));
        hint(form, 'body', '');
    });
    resetHints(form);
}

async function showApp() {
    const me = await api('GET', '/api/users/me');
    $('#username').textContent = me.username;
    $('#user').hidden = false;
    $('#auth').hidden = true;
    $('#app').hidden = false;
    await render();
    connectHub();
}

let hub = null;
let toastTimer;

function showToast(title, text) {
    const toast = $('#toast');
    toast.replaceChildren(Object.assign(document.createElement('b'), { textContent: title }), ` — ${text}`);
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 6000);
}

async function connectHub() {
    if (hub || typeof signalR === 'undefined') return;
    hub = new signalR.HubConnectionBuilder()
        .withUrl('/hubs/notifications', { accessTokenFactory: () => localStorage.getItem('token') ?? '' })
        .withAutomaticReconnect()
        .build();
    hub.on('notification', (message) => {
        showToast(message.title, message.text);
        render();
    });
    try {
        await hub.start();
    } catch (exception) {
        $('#app-error').textContent = `Уведомления недоступны: ${exception.message}`;
        hub = null;
    }
}

function disconnectHub() {
    hub?.stop();
    hub = null;
}

let month = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
const shareToken = location.hash.startsWith('#share=') ? decodeURIComponent(location.hash.slice('#share='.length)) : null;
const tasksPath = shareToken ? `/api/shared/${encodeURIComponent(shareToken)}/tasks` : '/api/tasks';
const listsPath = shareToken ? `/api/shared/${encodeURIComponent(shareToken)}/lists` : '/api/lists';

function monthRange() {
    const start = new Date(month);
    start.setDate(1 - (start.getDay() + 6) % 7);
    const end = new Date(month.getFullYear(), month.getMonth() + 1, 1);
    end.setDate(end.getDate() + (7 - (end.getDay() + 6) % 7) % 7);
    return { start, end };
}

async function fetchAll(params) {
    const items = [];
    for (let offset = 0; ; offset += 100) {
        const page = await api('GET', `${tasksPath}?${new URLSearchParams({ ...params, limit: 100, offset })}`);
        items.push(...page.items);
        if (items.length >= page.total || page.items.length === 0) return items;
    }
}

const dayKey = (date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

function taskItem(task, part) {
    const item = document.createElement('li');
    item.dataset.id = task.id;
    if (!shareToken) {
        item.draggable = true;
        item.addEventListener('dragstart', (event) => {
            if (resizing) {
                event.preventDefault();
                return;
            }
            dragFromDay = item.closest('td')?.dataset.day ?? null;
            event.dataTransfer.setData('text/plain', task.id);
        });
        item.addEventListener('click', () => {
            if (performance.now() - resizedAt > 250) openTask(task);
        });
    }
    item.className = `priority-${task.priority} ${task.status === 'completed' ? 'completed' : task.dueAt && new Date(task.dueAt) < new Date() ? 'overdue' : ''}`;
    if (part && !(part.first && part.last)) item.classList.add('span', ...(part.first ? ['span-first'] : []), ...(part.last ? ['span-last'] : []));
    const showTitle = !part || part.first || part.rowStart;
    item.textContent = showTitle ? task.title + (task.recurrence ? ' ↻' : '') : '\u00a0';
    if (showTitle && task.reminder?.at) {
        const reminder = document.createElement('span');
        reminder.className = 'reminder-at';
        reminder.textContent = ` нап. ${new Date(task.reminder.at).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })}`;
        item.append(reminder);
    }
    item.title = task.dueAt ? (task.startAt ? `${new Date(task.startAt).toLocaleString()} — ` : '') + new Date(task.dueAt).toLocaleString() : '';
    if (part && !shareToken) {
        if (part.first) item.append(resizeHandle(task, 'start'));
        if (part.last) item.append(resizeHandle(task, 'end'));
    }
    return item;
}

let dragFromDay = null;
let resizing = null;
let resizedAt = 0;

function resizeHandle(task, edge) {
    const handle = document.createElement('span');
    handle.className = `handle handle-${edge}`;
    handle.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        resizing = { task, edge, target: null };
        document.body.classList.add('resizing');
    });
    return handle;
}

document.addEventListener('pointermove', (event) => {
    if (!resizing) return;
    const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest('#calendar td') ?? null;
    if (cell === resizing.target) return;
    resizing.target?.classList.remove('drop');
    resizing.target = cell;
    cell?.classList.add('drop');
});

document.addEventListener('pointerup', () => {
    if (!resizing) return;
    const { task, edge, target } = resizing;
    resizing = null;
    resizedAt = performance.now();
    document.body.classList.remove('resizing');
    target?.classList.remove('drop');
    if (target) resizeTask(task, edge, new Date(target.dataset.day));
});

async function resizeTask(task, edge, day) {
    let start = new Date(task.startAt ?? task.dueAt);
    let due = new Date(task.dueAt);
    const moved = edge === 'start' ? start : due;
    if (dayKey(moved) === dayKey(day)) return;
    moved.setFullYear(day.getFullYear(), day.getMonth(), day.getDate());
    if (start > due) [start, due] = [due, start];
    await saveDates(task.id, { startAt: dayKey(start) === dayKey(due) ? null : start.toISOString(), dueAt: due.toISOString() });
}

async function saveDates(id, changes) {
    try {
        await api('PATCH', `/api/tasks/${id}`, changes);
    } catch (exception) {
        $('#app-error').textContent = Object.values(exception.errors).flat().join(' ') || exception.message;
    }
    await render();
}

let tasksById = new Map();
let lists = [];
let editing = null;
let selectedList = null;

function editList(list) {
    const form = $('#list-form');
    form.id.value = list?.id ?? '';
    form.name.value = list?.name ?? '';
    form.color.value = list?.color ?? '#3366cc';
    $('#delete-list').hidden = !list;
    resetHints(form);
}

function renderLists() {
    const items = lists.map((list) => {
        const item = document.createElement('li');
        if (list.id === selectedList) item.className = 'selected';
        const swatch = document.createElement('span');
        swatch.className = 'swatch';
        swatch.style.background = list.color ?? '#ccc';
        const name = document.createElement('a');
        name.href = '#';
        name.textContent = list.name;
        name.addEventListener('click', (event) => {
            event.preventDefault();
            selectedList = selectedList === list.id ? null : list.id;
            render();
        });
        const edit = document.createElement('a');
        edit.href = '#';
        edit.textContent = '✎';
        edit.addEventListener('click', (event) => { event.preventDefault(); editList(list); });
        item.append(swatch, ' ', name);
        if (!shareToken) item.append(' ', edit);
        return item;
    });
    $('#lists').replaceChildren(...items);
}

async function submitList(action) {
    try {
        await action();
        editList(null);
        await render();
    } catch (exception) {
        showErrors($('#list-form'), exception);
    }
}

$('#list-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target;
    if (!validate(form)) return;
    const body = { name: form.name.value.trim(), color: form.color.value };
    submitList(() => form.id.value ? api('PATCH', `/api/lists/${form.id.value}`, body) : api('POST', '/api/lists', body));
});
$('#delete-list').addEventListener('click', () => {
    const id = $('#list-form').id.value;
    if (selectedList === id) selectedList = null;
    submitList(() => api('DELETE', `/api/lists/${id}`));
});

function toLocalInput(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const toIso = (value) => value ? new Date(value).toISOString() : null;

function snapshot(task) {
    const recurrence = task.recurrence;
    return {
        title: task.title,
        description: task.description,
        priority: task.priority,
        startAt: toIso(task.startAt),
        dueAt: toIso(task.dueAt),
        listId: task.listId ?? null,
        tags: task.tags,
        reminder: task.reminder?.at ? { at: toIso(task.reminder.at) } : null,
        recurrence: recurrence ? {
            frequency: recurrence.frequency,
            interval: recurrence.interval,
            ...(recurrence.daysOfWeek ? { daysOfWeek: recurrence.daysOfWeek } : {}),
            ...(recurrence.endAt ? { endAt: toIso(recurrence.endAt) } : {})
        } : null
    };
}

function readForm(form) {
    return {
        title: form.title.value.trim(),
        description: form.description.value,
        priority: form.priority.value,
        startAt: toIso(form.startAt.value),
        dueAt: toIso(form.dueAt.value),
        listId: form.listId.value || null,
        tags: form.tags.value.split(',').map((tag) => tag.trim()).filter(Boolean),
        reminder: form.reminderAt.value ? { at: toIso(form.reminderAt.value) } : null,
        recurrence: form.repeat.checked ? {
            frequency: form.frequency.value,
            interval: Number(form.interval.value),
            ...(form.frequency.value === 'weekly' ? { daysOfWeek: [...form.querySelectorAll('[name=daysOfWeek]:checked')].map((day) => day.value) } : {}),
            ...(form.endAt.value ? { endAt: toIso(form.endAt.value) } : {})
        } : null
    };
}

function syncRecurrence(form) {
    $('#recurrence').hidden = !form.repeat.checked;
    $('#days-of-week').hidden = form.frequency.value !== 'weekly';
}

function openTask(task) {
    editing = task;
    const form = $('#task-form');
    form.reset();
    $('#task-heading').textContent = task ? 'Задача' : 'Новая задача';
    form.listId.replaceChildren(new Option('—', ''), ...lists.map((list) => new Option(list.name, list.id)));
    if (task) {
        form.title.value = task.title;
        form.description.value = task.description;
        form.priority.value = task.priority;
        form.startAt.value = toLocalInput(task.startAt);
        form.dueAt.value = toLocalInput(task.dueAt);
        form.listId.value = task.listId ?? '';
        form.tags.value = task.tags.join(', ');
        form.reminderAt.value = toLocalInput(task.reminder?.at);
        form.repeat.checked = Boolean(task.recurrence);
        form.frequency.value = task.recurrence?.frequency ?? 'daily';
        form.interval.value = task.recurrence?.interval ?? 1;
        for (const day of form.querySelectorAll('[name=daysOfWeek]')) day.checked = task.recurrence?.daysOfWeek?.includes(day.value) ?? false;
        form.endAt.value = toLocalInput(task.recurrence?.endAt);
    }
    syncRecurrence(form);
    resetHints(form);
    $('#toggle-status').hidden = $('#delete-task').hidden = !task;
    $('#toggle-status').textContent = task?.status === 'completed' ? 'Вернуть' : 'Выполнить';
    $('#task-dialog').showModal();
}

async function submitTask(action) {
    try {
        await action();
        $('#task-dialog').close();
        await render();
    } catch (exception) {
        showErrors($('#task-form'), exception);
    }
}

$('#task-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate(event.target)) return;
    const values = readForm(event.target);
    submitTask(async () => {
        if (!editing) return api('POST', '/api/tasks', values);
        const before = snapshot(editing);
        const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key])));
        if (Object.keys(changes).length > 0) await api('PATCH', `/api/tasks/${editing.id}`, changes);
    });
});
$('#task-form').addEventListener('change', (event) => {
    syncRecurrence(event.currentTarget);
    hint(event.currentTarget, 'recurrence', recurrenceRule(event.currentTarget));
});
$('#toggle-status').addEventListener('click', () =>
    submitTask(() => api('POST', `/api/tasks/${editing.id}/${editing.status === 'completed' ? 'reopen' : 'complete'}`)));
$('#delete-task').addEventListener('click', () => submitTask(() => api('DELETE', `/api/tasks/${editing.id}`)));
$('#cancel').addEventListener('click', () => $('#task-dialog').close());
$('#new-task').addEventListener('click', () => openTask(null));

const shiftDays = (iso, days) => {
    const date = new Date(iso);
    date.setDate(date.getDate() + days);
    return date.toISOString();
};

async function moveTask(id, day) {
    const task = tasksById.get(id);
    if (!task) return;
    if (!day) return saveDates(id, { dueAt: null });
    if (task.dueAt && dragFromDay) {
        const shift = Math.round((day - new Date(dragFromDay)) / 86400000);
        if (shift === 0) return;
        return saveDates(id, { dueAt: shiftDays(task.dueAt, shift), ...(task.startAt ? { startAt: shiftDays(task.startAt, shift) } : {}) });
    }
    const dueAt = new Date(day);
    dueAt.setHours(9, 0, 0, 0);
    await saveDates(id, { dueAt: dueAt.toISOString() });
}

function dropZone(element, day) {
    element.addEventListener('dragover', (event) => {
        event.preventDefault();
        element.classList.add('drop');
    });
    element.addEventListener('dragleave', () => element.classList.remove('drop'));
    element.addEventListener('drop', (event) => {
        event.preventDefault();
        element.classList.remove('drop');
        moveTask(event.dataTransfer.getData('text/plain'), day);
    });
}

function activeFilters() {
    const form = $('#filters');
    const filters = selectedList ? { listId: selectedList } : {};
    if (form.status.value) filters.status = form.status.value;
    if (form.priority.value) filters.priority = form.priority.value;
    const tag = form.tag.value.trim();
    if (tag) filters.tag = tag.slice(0, 50);
    const q = form.q.value.trim();
    if (q) filters.q = q.slice(0, 100);
    if (form.overdue.checked) filters.overdue = 'true';
    $('#clear-filters').hidden = Object.keys(filters).length === (selectedList ? 1 : 0);
    return filters;
}

function reminderItem(task) {
    const item = document.createElement('li');
    const at = new Date(task.reminder.at);
    const now = new Date();
    if (!task.reminder.sentAt && at < now) item.className = 'overdue';
    const time = document.createElement('span');
    time.className = 'reminder-at';
    time.textContent = at.toLocaleString('ru', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const title = document.createElement('a');
    title.href = '#';
    title.textContent = task.title;
    title.addEventListener('click', (event) => { event.preventDefault(); openTask(task); });
    item.append(time, ' ', title);
    if (task.reminder.sentAt) {
        const sent = document.createElement('span');
        sent.className = 'reminder-at';
        sent.textContent = ` — отправлено ${new Date(task.reminder.sentAt).toLocaleString('ru', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`;
        item.append(sent);
    }
    return item;
}

function renderReminders(tasks) {
    const withReminder = tasks.filter((task) => task.reminder?.at);
    const upcoming = withReminder.filter((task) => !task.reminder.sentAt).sort((a, b) => new Date(a.reminder.at) - new Date(b.reminder.at));
    const sent = withReminder.filter((task) => task.reminder.sentAt).sort((a, b) => new Date(b.reminder.sentAt) - new Date(a.reminder.sentAt)).slice(0, 20);
    $('#upcoming').replaceChildren(...upcoming.map(reminderItem));
    $('#sent').replaceChildren(...sent.map(reminderItem));
}

async function render() {
    const { start, end } = monthRange();
    $('#month-title').textContent = month.toLocaleDateString('ru', { month: 'long', year: 'numeric' });
    $('#app-error').textContent = '';
    let tasks = [];
    let undated = [];
    let open = [];
    const filters = activeFilters();
    try {
        [tasks, undated, open, lists] = await Promise.all([
            fetchAll({ ...filters, from: start.toISOString(), to: end.toISOString(), sort: 'dueAt' }),
            shareToken ? [] : fetchAll({ ...filters, dueAt: 'none', sort: 'createdAt' }),
            shareToken ? [] : fetchAll({ status: 'open', sort: 'dueAt' }),
            api('GET', listsPath)
        ]);
    } catch (exception) {
        if (shareToken && exception.status === 404) {
            $('#share-error').hidden = false;
            $('#app').hidden = true;
            return;
        }
        $('#app-error').textContent = exception.message;
    }
    renderLists();
    renderReminders(open);
    tasksById = new Map([...tasks, ...undated].map((task) => [task.id, task]));
    $('#undated').replaceChildren(...undated.map(taskItem));
    const byDay = new Map();
    const ordered = [...tasks].sort((a, b) => new Date(a.startAt ?? a.dueAt) - new Date(b.startAt ?? b.dueAt));
    for (const task of ordered) {
        const first = new Date(task.startAt ?? task.dueAt);
        const last = new Date(task.dueAt);
        const day = new Date(Math.max(first, start));
        day.setHours(0, 0, 0, 0);
        for (; day <= last && day < end; day.setDate(day.getDate() + 1)) {
            const key = dayKey(day);
            if (!byDay.has(key)) byDay.set(key, []);
            byDay.get(key).push({ task, first: key === dayKey(first), last: key === dayKey(last), rowStart: day.getDay() === 1 });
        }
    }
    const body = $('#calendar tbody');
    body.replaceChildren();
    const today = dayKey(new Date());
    for (let day = new Date(start); day < end; day.setDate(day.getDate() + 1)) {
        if (day.getDay() === 1) body.appendChild(document.createElement('tr'));
        const cell = document.createElement('td');
        cell.dataset.day = new Date(day).toISOString();
        if (!shareToken) dropZone(cell, new Date(day));
        if (day.getMonth() !== month.getMonth()) cell.className = 'other';
        if (dayKey(day) === today) cell.classList.add('today');
        const number = document.createElement('div');
        number.className = 'day';
        number.textContent = day.getDate();
        const list = document.createElement('ul');
        for (const part of byDay.get(dayKey(day)) || []) list.appendChild(taskItem(part.task, part));
        cell.append(number, list);
        body.lastChild.appendChild(cell);
    }
}

$('#prev').addEventListener('click', () => { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); render(); });
$('#next').addEventListener('click', () => { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); render(); });
$('#today').addEventListener('click', () => { month = new Date(new Date().getFullYear(), new Date().getMonth(), 1); render(); });
dropZone($('#undated'), null);

$('#auth').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    if (!validate(form)) return;
    const credentials = { username: form.username.value.trim(), password: form.password.value };
    try {
        if (event.submitter.value === 'register') await api('POST', '/api/auth/register', credentials);
        const token = await api('POST', '/api/auth/login', credentials);
        localStorage.setItem('token', token.accessToken);
        form.reset();
        resetHints(form);
        await showApp();
    } catch (exception) {
        showErrors(form, exception);
    }
});

$('#logout').addEventListener('click', (event) => {
    event.preventDefault();
    localStorage.removeItem('token');
    showAuth();
});

liveValidation($('#auth'));
liveValidation($('#list-form'));
liveValidation($('#task-form'));

let filterTimer;
$('#filters').addEventListener('input', (event) => {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(render, event.target.type === 'search' || event.target.name === 'tag' ? 300 : 0);
});
$('#filters').addEventListener('submit', (event) => event.preventDefault());
$('#filters').addEventListener('reset', () => setTimeout(render));

for (const tab of document.querySelectorAll('.tab')) tab.addEventListener('click', () => {
    const reminders = tab.dataset.tab === 'reminders';
    for (const other of document.querySelectorAll('.tab')) other.classList.toggle('active', other === tab);
    $('#reminders').hidden = !reminders;
    $('#calendar').hidden = $('#filters').hidden = $('.legend').hidden = reminders;
});

function showShareUrl(token) {
    $('#share-url').value = token ? `${location.origin}/#share=${token}` : '';
    $('#share-create').hidden = Boolean(token);
    $('#share-copy').hidden = $('#share-revoke').hidden = !token;
    $('#share-dialog-error').textContent = '';
}

async function shareAction(action) {
    try {
        await action();
    } catch (exception) {
        $('#share-dialog-error').textContent = exception.message;
    }
}

$('#share').addEventListener('click', (event) => {
    event.preventDefault();
    showShareUrl(null);
    $('#share-dialog').showModal();
    shareAction(async () => {
        try {
            showShareUrl((await api('GET', '/api/share')).token);
        } catch (exception) {
            if (exception.status !== 404) throw exception;
        }
    });
});
$('#share-create').addEventListener('click', () => shareAction(async () => showShareUrl((await api('POST', '/api/share')).token)));
$('#share-revoke').addEventListener('click', () => shareAction(async () => {
    await api('DELETE', '/api/share');
    showShareUrl(null);
}));
$('#share-copy').addEventListener('click', () => shareAction(async () => {
    await navigator.clipboard.writeText($('#share-url').value);
    $('#share-copy').textContent = 'Скопировано';
    setTimeout(() => { $('#share-copy').textContent = 'Скопировать'; }, 1500);
}));

function showSharedCalendar() {
    document.body.classList.add('read-only');
    $('#viewer').hidden = false;
    $('#app').hidden = false;
    render();
}

window.addEventListener('hashchange', () => location.reload());

if (shareToken) showSharedCalendar();
else if (localStorage.getItem('token')) showApp().catch(showAuth);
else showAuth();
