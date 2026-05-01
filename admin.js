require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const fs = require('fs');
const path = require('path');

const bot = new TelegramBot(process.env.ADMIN_BOT_TOKEN, { polling: true });
const ADMIN_IDS = (process.env.ADMIN_IDS || '').split(',').map(id => parseInt(id.trim())).filter(id => !isNaN(id));

function isAdmin(id) { return ADMIN_IDS.includes(id); }

function getApps() {
    return JSON.parse(fs.readFileSync('./apps.json', 'utf8')).apps;
}

function saveApps(apps) {
    fs.writeFileSync('./apps.json', JSON.stringify({ apps }, null, 2));
}

// ── Главное меню админа ──
function adminMenu(chatId) {
    bot.sendMessage(chatId, '🔧 *Панель администратора*', {
        parse_mode: 'Markdown',
        reply_markup: {
            keyboard: [
                [{ text: '📦 Управление файлами' }],
                [{ text: '📋 Список приложений' }],
                [{ text: 'ℹ️ Статус' }]
            ],
            resize_keyboard: true
        }
    });
}

// ── Список приложений с управлением ──
function showAppsAdmin(chatId) {
    const apps = getApps();
    apps.forEach(app => {
        const fileExists = fs.existsSync(path.resolve(app.file));
        const text = `${app.icon} *${app.name}*\nВерсия: \`${app.version}\`\nФайл: \`${app.file}\`\nСтатус: ${fileExists ? '✅ Файл есть' : '❌ Файл отсутствует'}`;
        bot.sendMessage(chatId, text, {
            parse_mode: 'Markdown',
            reply_markup: {
                inline_keyboard: [
                    [{ text: '📤 Обновить файл', callback_data: `update_file_${app.id}` }],
                    [{ text: '✏️ Изменить версию', callback_data: `update_ver_${app.id}` }]
                ]
            }
        });
    });
}

// Состояния ожидания
const waitingStates = new Map();

bot.onText(/\/start/, (msg) => {
    if (!isAdmin(msg.from.id)) return bot.sendMessage(msg.chat.id, '❌ Нет доступа');
    adminMenu(msg.chat.id);
});

bot.on('message', (msg) => {
    const chatId = msg.chat.id;
    if (!isAdmin(msg.from.id)) return bot.sendMessage(chatId, '❌ Нет доступа');

    const text = msg.text;
    const state = waitingStates.get(chatId);

    if (text === '📦 Управление файлами') return showAppsAdmin(chatId);
    if (text === '📋 Список приложений') return showAppsAdmin(chatId);
    if (text === 'ℹ️ Статус') {
        const apps = getApps();
        const lines = apps.map(a => {
            const exists = fs.existsSync(path.resolve(a.file));
            return `${a.icon} ${a.name} v${a.version} — ${exists ? '✅' : '❌'}`;
        }).join('\n');
        return bot.sendMessage(chatId, `📊 *Статус файлов:*\n\n${lines}`, { parse_mode: 'Markdown' });
    }

    // Обновление версии
    if (state?.action === 'update_version' && text) {
        const apps = getApps();
        const app = apps.find(a => a.id === state.appId);
        if (app) {
            app.version = text;
            saveApps(apps);
            bot.sendMessage(chatId, `✅ Версия *${app.name}* обновлена до \`${text}\``, { parse_mode: 'Markdown' });
        }
        waitingStates.delete(chatId);
        return;
    }

    // Обновление файла
    if (state?.action === 'update_file' && msg.document) {
        const apps = getApps();
        const app = apps.find(a => a.id === state.appId);
        if (!app) return;

        bot.sendMessage(chatId, '⏳ Скачиваю файл...');
        bot.getFileLink(msg.document.file_id).then(link => {
            const https = require('https');
            const http = require('http');
            const filePath = path.resolve(app.file);
            const dir = path.dirname(filePath);
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

            const file = fs.createWriteStream(filePath);
            const protocol = link.startsWith('https') ? https : http;
            protocol.get(link, (res) => {
                res.pipe(file);
                file.on('finish', () => {
                    file.close();
                    bot.sendMessage(chatId, `✅ Файл *${app.name}* обновлён!`, { parse_mode: 'Markdown' });
                    waitingStates.delete(chatId);
                });
            });
        }).catch(err => {
            bot.sendMessage(chatId, `❌ Ошибка: ${err.message}`);
            waitingStates.delete(chatId);
        });
    }
});

bot.on('callback_query', (query) => {
    const chatId = query.message.chat.id;
    if (!isAdmin(query.from.id)) return bot.answerCallbackQuery(query.id, { text: 'Нет доступа' });

    const data = query.data;
    bot.answerCallbackQuery(query.id);

    if (data.startsWith('update_file_')) {
        const appId = data.replace('update_file_', '');
        waitingStates.set(chatId, { action: 'update_file', appId });
        bot.sendMessage(chatId, '📤 Отправьте новый APK файл:', {
            reply_markup: { force_reply: true }
        });
    }

    if (data.startsWith('update_ver_')) {
        const appId = data.replace('update_ver_', '');
        waitingStates.set(chatId, { action: 'update_version', appId });
        bot.sendMessage(chatId, '✏️ Введите новую версию (например: 1.2.0):', {
            reply_markup: { force_reply: true }
        });
    }
});

bot.on('polling_error', (err) => console.error('Admin bot error:', err.message));
console.log('✅ Админ бот запущен');
