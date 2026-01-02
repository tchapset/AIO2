require('dotenv').config();

// Test de connexion PostgreSQL
const { Pool } = require('pg');

const testDB = async () => {
  try {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false }
    });
    
    const result = await pool.query('SELECT NOW()');
    console.log('✅ PostgreSQL connecté:', result.rows[0].now);
    await pool.end();
    return true;
  } catch (error) {
    console.error('❌ Erreur PostgreSQL:', error.message);
    return false;
  }
};

// Test Telegram token
const TelegramBot = require('node-telegram-bot-api');

const testTelegram = async () => {
  try {
    const bot = new TelegramBot(process.env.TELEGRAM_TOKEN, { 
      polling: false 
    });
    const me = await bot.getMe();
    console.log('✅ Telegram connecté:', me.username);
    return true;
  } catch (error) {
    console.error('❌ Erreur Telegram:', error.message);
    return false;
  }
};

// Exécuter les tests
(async () => {
  console.log('🔧 Tests de configuration...\n');
  
  console.log('1. Test PostgreSQL...');
  const dbOk = await testDB();
  
  console.log('\n2. Test Telegram...');
  const telegramOk = await testTelegram();
  
  console.log('\n📊 Résumé:');
  console.log(`- PostgreSQL: ${dbOk ? '✅ OK' : '❌ Erreur'}`);
  console.log(`- Telegram: ${telegramOk ? '✅ OK' : '❌ Erreur'}`);
  
  if (!telegramOk) {
    console.log('\n⚠️ Le token Telegram semble invalide.');
    console.log('Vérifiez-le sur @BotFather et assurez-vous que:');
    console.log('1. Le bot existe');
    console.log('2. Le token est correct');
    console.log('3. Aucun caractère n\'est manquant');
  }
  
  if (!dbOk) {
    console.log('\n⚠️ Problème de connexion PostgreSQL.');
    console.log('Vérifiez votre DATABASE_URL:');
    console.log('1. L\'URL est correcte');
    console.log('2. Le serveur accepte les connexions externes');
    console.log('3. Les identifiants sont valides');
  }
})();
