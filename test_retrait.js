require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');

const bot = new TelegramBot(process.env.TELEGRAM_TOKEN, {
  polling: { interval: 1000 }
});

// Test simple
bot.onText(/\/testcallback/, async (msg) => {
  const chatId = msg.chat.id;
  
  console.log('Création message avec callback...');
  
  const buttons = {
    reply_markup: {
      inline_keyboard: [
        [
          { 
            text: '✅ TEST APPOUVER (0.1 SOL)', 
            callback_data: 'confirm_withdrawal_0.1'
          },
          { 
            text: '❌ TEST ANNULER', 
            callback_data: 'cancel_withdrawal'
          }
        ]
      ]
    }
  };
  
  await bot.sendMessage(chatId, 
    '💰 **TEST DE RETRAIT**\n\n' +
    'Montant: 0.1 SOL\n' +
    'Net à recevoir: 0.099 SOL\n\n' +
    'Cliquez sur le bouton pour tester:',
    { parse_mode: 'HTML', ...buttons }
  );
});

// Gestionnaire de callback
bot.on('callback_query', async (callbackQuery) => {
  const chatId = callbackQuery.message.chat.id;
  const data = callbackQuery.data;
  const callbackQueryId = callbackQuery.id;
  
  console.log(`📞 Callback reçu: "${data}"`);
  
  await bot.answerCallbackQuery(callbackQueryId, {
    text: `Callback "${data}" traité!`,
    show_alert: false
  });
  
  if (data.startsWith('confirm_withdrawal_')) {
    const amount = data.replace('confirm_withdrawal_', '');
    await bot.sendMessage(chatId, `✅ Retrait ${amount} SOL approuvé!`);
  } else if (data === 'cancel_withdrawal') {
    await bot.sendMessage(chatId, '❌ Retrait annulé');
  }
});

console.log('🤖 Bot de test en ligne. Envoyez /testcallback');
