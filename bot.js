require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

// HTTP сервер для HuggingFace
http.createServer((req, res) => {
    res.writeHead(200); res.end('Overmind Bot running');
}).listen(7860, () => console.log('HTTP on 7860'));

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_TOKEN = process.env.ADMIN_BOT_TOKEN;
const ADMIN_IDS = (process.env.ADMIN_IDS || '').split(',').map(id => parseInt(id.trim())).filter(id => !isNaN(id));

if (!BOT_TOKEN || !ADMIN_TOKEN) {
    console.error('BOT_TOKEN or ADMIN_BOT_TOKEN not set!');
    process.exit(1);
}

console.log('BOT_TOKEN starts with:', BOT_TOKEN ? BOT_TOKEN.substring(0, 10) + '...' : 'NOT SET');
console.log('ADMIN_TOKEN starts with:', ADMIN_TOKEN ? ADMIN_TOKEN.substring(0, 10) + '...' : 'NOT SET');
console.log('ADMIN_IDS:', ADMIN_IDS);

const bot = new TelegramBot(BOT_TOKEN, { polling: false });
const adminBot = new TelegramBot(ADMIN_TOKEN, { polling: false });

async function startBot(instance, name) {
    while (true) {
        try {
            const me = await instance.getMe();
            console.log(`${name} ok: @${me.username}`);
            instance.startPolling({ restart: true });
            return;
        } catch (e) {
            console.log(`${name} waiting...`);
            await new Promise(r => setTimeout(r, 3000));
        }
    }
}

startBot(bot, 'Bot');
startBot(adminBot, 'AdminBot');

const APPS_FILE = './apps.json';
const FILES_DIR = './files';
if (!fs.existsSync(FILES_DIR)) fs.mkdirSync(FILES_DIR);

function getApps() {
    if (!fs.existsSync(APPS_FILE)) fs.writeFileSync(APPS_FILE, JSON.stringify({ apps: [] }, null, 2));
    return JSON.parse(fs.readFileSync(APPS_FILE, 'utf8')).apps;
}
function saveApps(apps) {
    fs.writeFileSync(APPS_FILE, JSON.stringify({ apps }, null, 2));
}
function isAdmin(id) { return ADMIN_IDS.includes(id); }

// Скачать файл из Telegram
function downloadFile(bot, fileId, destPath) {
    return new Promise((resolve, reject) => {
        bot.getFileLink(fileId).then(link => {
            const file = fs.createWriteStream(destPath);
            https.get(link, res => {
                res.pipe(file);
                file.on('finish', () => { file.close(); resolve(); });
            }).on('error', reject);
        }).catch(reject);
    });
}

// ══════════════════════════════════════
// ОСНОВНОЙ БОТ
// ══════════════════════════════════════

function mainMenu(chatId) {
    bot.sendMessage(chatId, '👋 Добро пожаловать в *Overmind*\n\nВыберите действие:', {
        parse_mode: 'Markdown',
        reply_markup: {
            keyboard: [
                [{ text: '📦 Получить приложение' }],
                [{ text: '🐛 Репорт бага' }],
                [{ text: 'ℹ️ О нас' }]
            ],
            resize_keyboard: true
        }
    });
}

function showApps(chatId) {
    const apps = getApps();
    if (apps.length === 0) return bot.sendMessage(chatId, '📦 Пока нет доступных приложений.');
    const buttons = apps.map(app => ([{
        text: `${app.icon || '📱'} ${app.name} v${app.version}`,
        callback_data: `app_${app.id}`
    }]));
    bot.sendMessage(chatId, '📦 *Доступные приложения:*', {
        parse_mode: 'Markdown',
        reply_markup: { inline_keyboard: buttons }
    });
}

async function sendApp(chatId, appId) {
    const app = getApps().find(a => a.id === appId);
    if (!app) return bot.sendMessage(chatId, '❌ Приложение не найдено');
    const filePath = path.resolve(app.file);
    if (!fs.existsSync(filePath)) {
        return bot.sendMessage(chatId, `❌ Файл *${app.name}* пока недоступен.`, { parse_mode: 'Markdown' });
    }
    await bot.sendMessage(chatId, `📲 Отправляю *${app.name}*...`, { parse_mode: 'Markdown' });
    await bot.sendDocument(chatId, filePath, {
        caption: `📱 *${app.name}*\nВерсия: ${app.version}\n\n${app.description || ''}`,
        parse_mode: 'Markdown'
    });
}

// Репорт — вся форма сразу одним сообщением
function showReportForm(chatId) {
    bot.sendMessage(chatId,
        `🐛 *Репорт бага*\n\nОпишите баг в одном сообщении по форме:\n\n` +
        `*Приложение:* (название)\n` +
        `*Тип бага:* Функциональный / Визуальный / Краш\n` +
        `*Версия:* (версию смотри в Настройках)\n` +
        `*Описание:* (что произошло и как воспроизвести)\n\n` +
        `_Можно также прикрепить скриншот к сообщению_`,
        { parse_mode: 'Markdown' }
    );
    reportWaiting.add(chatId);
}

const reportWaiting = new Set();

function sendReportToAdmins(from, text, photoId) {
    const msg = `🐛 *Новый репорт бага*\n\n` +
        `👤 От: @${from.username || 'unknown'} (ID: \`${from.id}\`)\n\n` +
        `📝 *Текст репорта:*\n${text}`;
    ADMIN_IDS.forEach(adminId => {
        if (photoId) {
            adminBot.sendPhoto(adminId, photoId, { caption: msg, parse_mode: 'Markdown' });
        } else {
            adminBot.sendMessage(adminId, msg, { parse_mode: 'Markdown' });
        }
    });
}

bot.onText(/\/start/, (msg) => mainMenu(msg.chat.id));

bot.on('message', (msg) => {
    const chatId = msg.chat.id;
    const text = msg.text;

    if (text === '📦 Получить приложение') return showApps(chatId);
    if (text === '🐛 Репорт бага') return showReportForm(chatId);
    if (text === 'ℹ️ О нас') {
        return bot.sendMessage(chatId, '🏢 *Overmind*\n\nРазрабатываем полезные приложения.', { parse_mode: 'Markdown' });
    }

    // Принять репорт — любое сообщение после показа формы
    if (reportWaiting.has(chatId)) {
        reportWaiting.delete(chatId);
        const photoId = msg.photo ? msg.photo[msg.photo.length - 1].file_id : null;
        const reportText = text || msg.caption || '(без текста)';
        sendReportToAdmins(msg.from, reportText, photoId);
        bot.sendMessage(chatId, '✅ *Репорт отправлен!*\n\nСпасибо, мы рассмотрим ваш баг.', { parse_mode: 'Markdown' });
        return mainMenu(chatId);
    }
});

// Отдельный обработчик для фото без подписи
bot.on('photo', (msg) => {
    const chatId = msg.chat.id;
    if (reportWaiting.has(chatId)) {
        reportWaiting.delete(chatId);
        const photoId = msg.photo[msg.photo.length - 1].file_id;
        const reportText = msg.caption || '(скриншот без описания)';
        sendReportToAdmins(msg.from, reportText, photoId);
        bot.sendMessage(chatId, '✅ *Репорт отправлен!*\n\nСпасибо, мы рассмотрим ваш баг.', { parse_mode: 'Markdown' });
        mainMenu(chatId);
    }
});

bot.on('callback_query', (query) => {
    bot.answerCallbackQuery(query.id);
    if (query.data.startsWith('app_')) {
        sendApp(query.message.chat.id, query.data.replace('app_', ''));
    }
});

bot.on('polling_error', (err) => {
    if (!err.message.includes('TLS') && !err.message.includes('socket')) {
        console.error('Bot error:', err.message);
    }
});
console.log('✅ Основной бот запущен');

// ══════════════════════════════════════
// АДМИН БОТ
// ══════════════════════════════════════

const adminStates = new Map();

function adminMenu(chatId) {
    adminBot.sendMessage(chatId, '🔧 *Панель администратора*', {
        parse_mode: 'Markdown',
        reply_markup: {
            keyboard: [
                [{ text: '📦 Управление файлами' }],
                [{ text: '➕ Новый файл' }],
                [{ text: 'ℹ️ Статус' }]
            ],
            resize_keyboard: true
        }
    });
}

function showAppsAdmin(chatId) {
    const apps = getApps();
    if (apps.length === 0) return adminBot.sendMessage(chatId, 'Нет приложений.');
    apps.forEach(app => {
        const exists = fs.existsSync(path.resolve(app.file));
        adminBot.sendMessage(chatId,
            `${app.icon || '📱'} *${app.name}*\nВерсия: \`${app.version}\`\nФайл: ${exists ? '✅ Есть' : '❌ Отсутствует'}`,
            {
                parse_mode: 'Markdown',
                reply_markup: {
                    inline_keyboard: [
                        [{ text: '📤 Обновить файл', callback_data: `upd_file_${app.id}` }],
                        [{ text: '✏️ Изменить версию', callback_data: `upd_ver_${app.id}` }],
                        [{ text: '🗑 Удалить', callback_data: `del_app_${app.id}` }]
                    ]
                }
            }
        );
    });
}

adminBot.onText(/\/start/, (msg) => {
    if (!isAdmin(msg.from.id)) return adminBot.sendMessage(msg.chat.id, '❌ Нет доступа');
    adminMenu(msg.chat.id);
});

adminBot.on('message', async (msg) => {
    const chatId = msg.chat.id;
    if (!isAdmin(msg.from.id)) return;
    const text = msg.text;
    const state = adminStates.get(chatId);

    if (text === '📦 Управление файлами') return showAppsAdmin(chatId);
    if (text === 'ℹ️ Статус') {
        const apps = getApps();
        const lines = apps.length
            ? apps.map(a => `${a.icon || '📱'} ${a.name} v${a.version} — ${fs.existsSync(path.resolve(a.file)) ? '✅' : '❌'}`).join('\n')
            : 'Нет приложений';
        return adminBot.sendMessage(chatId, `📊 *Статус:*\n\n${lines}`, { parse_mode: 'Markdown' });
    }

    // Новый файл — шаг 1: название
    if (text === '➕ Новый файл') {
        adminStates.set(chatId, { action: 'new_app', step: 1, data: {} });
        return adminBot.sendMessage(chatId, '➕ *Новое приложение*\n\n*Шаг 1/4* — Введите название приложения:', { parse_mode: 'Markdown' });
    }

    // Новый файл — шаг 1: получили название
    if (state?.action === 'new_app' && state.step === 1 && text) {
        state.data.name = text; state.step = 2;
        adminStates.set(chatId, state);
        return adminBot.sendMessage(chatId, '*Шаг 2/4* — Введите описание приложения:', { parse_mode: 'Markdown' });
    }

    // Новый файл — шаг 2: получили описание
    if (state?.action === 'new_app' && state.step === 2 && text) {
        state.data.description = text; state.step = 3;
        adminStates.set(chatId, state);
        return adminBot.sendMessage(chatId, '*Шаг 3/4* — Введите версию (\u043dапример: 1.0.0):', { parse_mode: 'Markdown' });
    }

    // Новый файл — шаг 3: получили версию
    if (state?.action === 'new_app' && state.step === 3 && text) {
        state.data.version = text; state.step = 4;
        adminStates.set(chatId, state);
        return adminBot.sendMessage(chatId, '*Шаг 4/4* — Отправьте файл приложения (.apk, .exe, любой):', { parse_mode: 'Markdown' });
    }

    // Новый файл — шаг 4: получили файл
    if (state?.action === 'new_app' && state.step === 4 && msg.document) {
        const { name, description, version } = state.data;
        const id = name.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');
        const ext = path.extname(msg.document.file_name || '') || '.bin';
        const fileName = `files/${id}${ext}`;
        adminBot.sendMessage(chatId, '⏳ Загружаю файл...');
        try {
            await downloadFile(adminBot, msg.document.file_id, path.resolve(fileName));
            const apps = getApps();
            const existing = apps.findIndex(a => a.id === id);
            const newApp = { id, name, description: description || '', version: version || '1.0.0', file: fileName, icon: '📱' };
            if (existing >= 0) apps[existing] = newApp;
            else apps.push(newApp);
            saveApps(apps);
            adminStates.delete(chatId);
            adminBot.sendMessage(chatId,
                `✅ *${name}* добавлено!\nВерсия: ${version}\nОписание: ${description}`,
                { parse_mode: 'Markdown' });
        } catch (err) {
            adminBot.sendMessage(chatId, `❌ Ошибка: ${err.message}`);
            adminStates.delete(chatId);
        }
        return;
    }

    // Обновить версию
    if (state?.action === 'upd_ver' && text) {
        const apps = getApps();
        const app = apps.find(a => a.id === state.appId);
        if (app) { app.version = text; saveApps(apps); }
        adminBot.sendMessage(chatId, `✅ Версия обновлена до \`${text}\``, { parse_mode: 'Markdown' });
        adminStates.delete(chatId);
        return;
    }

    // Обновить файл
    if (state?.action === 'upd_file' && msg.document) {
        const apps = getApps();
        const app = apps.find(a => a.id === state.appId);
        if (!app) return;
        adminBot.sendMessage(chatId, '⏳ Загружаю файл...');
        try {
            await downloadFile(adminBot, msg.document.file_id, path.resolve(app.file));
            adminBot.sendMessage(chatId, `✅ Файл *${app.name}* обновлён!`, { parse_mode: 'Markdown' });
        } catch (err) {
            adminBot.sendMessage(chatId, `❌ Ошибка: ${err.message}`);
        }
        adminStates.delete(chatId);
    }
});

adminBot.on('callback_query', (query) => {
    const chatId = query.message.chat.id;
    if (!isAdmin(query.from.id)) return adminBot.answerCallbackQuery(query.id, { text: 'Нет доступа' });
    adminBot.answerCallbackQuery(query.id);
    const data = query.data;

    if (data.startsWith('upd_file_')) {
        adminStates.set(chatId, { action: 'upd_file', appId: data.replace('upd_file_', '') });
        adminBot.sendMessage(chatId, '📤 Отправьте новый APK файл:');
    }
    if (data.startsWith('upd_ver_')) {
        adminStates.set(chatId, { action: 'upd_ver', appId: data.replace('upd_ver_', '') });
        adminBot.sendMessage(chatId, '✏️ Введите новую версию:');
    }
    if (data.startsWith('del_app_')) {
        const appId = data.replace('del_app_', '');
        const apps = getApps().filter(a => a.id !== appId);
        saveApps(apps);
        adminBot.sendMessage(chatId, '🗑 Приложение удалено.');
    }
});

adminBot.on('polling_error', (err) => {
    if (!err.message.includes('TLS') && !err.message.includes('socket')) {
        console.error('Admin bot error:', err.message);
    }
});
console.log('✅ Админ бот запущен');
