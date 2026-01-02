// bot.js – COVESTING TRADING BOT - VERSION COMPLÈTE AVEC HTML
require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const express = require('express');
const { Pool } = require('pg');
const axios = require('axios');
const { Connection, Keypair, PublicKey, Transaction, SystemProgram, LAMPORTS_PER_SOL, sendAndConfirmTransaction } = require('@solana/web3.js');
const bs58 = require('bs58');

const app = express();
app.use(express.json());

// Configuration optimisée du bot
const bot = new TelegramBot(process.env.TELEGRAM_TOKEN, {
  polling: {
    interval: 1000,  // 1 seconde
    autoStart: true,
    params: {
      timeout: 30,
      limit: 10
    }
  }
});

// Middleware pour maintenir l'instance active
app.get('/health', (req, res) => {
  res.status(200).json({ 
    status: 'healthy', 
    uptime: process.uptime(),
    timestamp: new Date().toISOString() 
  });
});

// Ping toutes les 4 minutes pour maintenir l'instance active
setInterval(() => {
  axios.get(`http://localhost:${process.env.PORT || 8000}/health`).catch(() => {});
}, 4 * 60 * 1000);

// Fonction pour limiter la longueur des messages
function truncateMessage(message, maxLength = 4000) {
  if (message.length <= maxLength) return message;
  return message.substring(0, maxLength - 3) + '...';
}

// Gestion des erreurs
process.on('uncaughtException', (error) => {
  console.error('❌ Exception non capturée:', error.message);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('❌ Rejet non géré:', promise, 'raison:', reason);
});

// Fonction safe pour répondre aux callbacks
async function safeAnswerCallbackQuery(callbackQueryId, options = {}) {
  try {
    await bot.answerCallbackQuery(callbackQueryId, options);
    return true;
  } catch (error) {
    if (error.message.includes('query is too old')) {
      return false;
    } else {
      console.error('Erreur callback query:', error.message);
      throw error;
    }
  }
}

// Configuration
const ADMIN_ID = parseInt(process.env.ADMIN_ID || 0);
const MIN_DEPOSIT_USD = 10;
const MIN_WITHDRAW = 0.01;
const MIN_NET_AMOUNT = 0.005;
const NOWPAYMENTS_API_KEY = process.env.NOWPAYMENTS_API_KEY;
const WEBHOOK_DOMAIN = process.env.WEBHOOK_DOMAIN;
const SUPPORT_USERNAME = process.env.SUPPORT_USERNAME || 'covesting_support';
const DEPOSIT_WALLET = process.env.DEPOSIT_WALLET;
const COMMUNITY_LINK = process.env.COMMUNITY_LINK || 'https://t.me/covesting_community';
const BOT_USERNAME = process.env.BOT_USERNAME || 'CovestingTradingBot';

// Configuration PostgreSQL
const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://koyeb-adm:npg_QCu3XtSKA1nR@ep-lucky-glade-agvrp7z0.c-2.eu-central-1.pg.koyeb.app/koyebdb',
  ssl: {
    rejectUnauthorized: false,
    sslmode: 'require'  // <-- AJOUTER CETTE LIGNE
  }
});

// Test de connexion PostgreSQL
pool.query('SELECT NOW()', (err, res) => {
  if (err) {
    console.error('❌ Erreur connexion PostgreSQL:', err.message);
  } else {
    console.log('✅ PostgreSQL connecté avec succès:', res.rows[0].now);
  }
});

// Prix SOL et USDT en temps réel
let SOL_PRICE = 150.00;
let USDT_PRICE = 1.00;
let WITHDRAWALS_ENABLED = true;

// Configuration Solana
let connection;
let walletKeypair;

try {
  if (process.env.SOLANA_PRIVATE_KEY && process.env.SOLANA_RPC) {
    const privateKeyUint8Array = bs58.decode(process.env.SOLANA_PRIVATE_KEY);
    walletKeypair = Keypair.fromSecretKey(privateKeyUint8Array);
    
    connection = new Connection(
      process.env.SOLANA_RPC || 'https://api.mainnet-beta.solana.com',
      'confirmed'
    );
    
    console.log('✅ Solana Web3 initialisé');
    console.log(`💰 Adresse Wallet: ${walletKeypair.publicKey.toString()}`);
  } else {
    console.log('⚠️ Configuration Solana manquante');
    connection = new Connection('https://api.devnet.solana.com', 'confirmed');
  }
} catch (error) {
  console.error('❌ Erreur initialisation Solana:', error.message);
}

// Initialisation de la base de données
async function initializeDatabase() {
  try {
    // Table users
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        user_id BIGINT PRIMARY KEY,
        username TEXT,
        plans TEXT DEFAULT '[]',
        main_balance NUMERIC DEFAULT 0,
        trading_balance NUMERIC DEFAULT 0,
        referral_balance NUMERIC DEFAULT 0,
        referral_earnings_total NUMERIC DEFAULT 0,
        total_earnings_since_start NUMERIC DEFAULT 0,
        deposited NUMERIC DEFAULT 0,
        referrer BIGINT,
        referrals INTEGER DEFAULT 0,
        valid_referrals INTEGER DEFAULT 0,
        wallet TEXT,
        last_claim BIGINT DEFAULT 0,
        last_withdraw BIGINT DEFAULT 0,
        last_daily_withdrawal DATE DEFAULT NULL,
        withdrawal_count_today INTEGER DEFAULT 0,
        free_plan_activated BOOLEAN DEFAULT FALSE,
        free_plan_expiry BIGINT DEFAULT 0,
        free_plan_requirements_met BOOLEAN DEFAULT FALSE,
        withdrawal_pending NUMERIC DEFAULT 0,
        withdrawal_status TEXT DEFAULT 'none',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        waitlist_position INTEGER DEFAULT NULL,
        waitlist_joined_at BIGINT DEFAULT NULL,
        waitlist_access_granted BOOLEAN DEFAULT FALSE,
        access_code_used TEXT DEFAULT NULL,
        referral_code TEXT UNIQUE,
        total_withdrawn NUMERIC DEFAULT 0,
        total_deposited_usdt NUMERIC DEFAULT 0,
        total_withdrawn_usdt NUMERIC DEFAULT 0,
        last_notification_sent TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        notification_count INTEGER DEFAULT 0,
        trading_timer_end BIGINT DEFAULT 0
      )
    `);

    // Index
    await pool.query('CREATE INDEX IF NOT EXISTS idx_users_wallet ON users(wallet)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_users_referral_code ON users(referral_code)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_users_referrer ON users(referrer)');

    // Table withdrawals
    await pool.query(`
      CREATE TABLE IF NOT EXISTS withdrawals (
        id SERIAL PRIMARY KEY,
        user_id BIGINT,
        amount NUMERIC,
        amount_usdt NUMERIC,
        fees NUMERIC DEFAULT 0,
        net_amount NUMERIC,
        net_amount_usdt NUMERIC,
        address TEXT,
        status TEXT DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        processed_at TIMESTAMP,
        admin_notes TEXT,
        txid TEXT,
        cancelled_by_admin BOOLEAN DEFAULT FALSE,
        user_approved BOOLEAN DEFAULT FALSE,
        fees_paid_by_user BOOLEAN DEFAULT TRUE
      )
    `);

    // Table transactions
    await pool.query(`
      CREATE TABLE IF NOT EXISTS transactions (
        id SERIAL PRIMARY KEY,
        user_id BIGINT,
        type TEXT,
        amount NUMERIC,
        amount_usdt NUMERIC,
        description TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Table payments
    await pool.query(`
      CREATE TABLE IF NOT EXISTS payments (
        id SERIAL PRIMARY KEY,
        user_id BIGINT,
        plan TEXT,
        amount NUMERIC,
        amount_usdt NUMERIC,
        payment_id TEXT UNIQUE,
        payment_method TEXT DEFAULT 'nowpayments',
        status TEXT DEFAULT 'pending',
        payment_url TEXT,
        invoice_id TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP
      )
    `);

    // Table referral_earnings
    await pool.query(`
      CREATE TABLE IF NOT EXISTS referral_earnings (
        id SERIAL PRIMARY KEY,
        referrer_id BIGINT,
        referral_id BIGINT,
        level INTEGER,
        amount NUMERIC,
        amount_usdt NUMERIC,
        description TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Table fee_logs
    await pool.query(`
      CREATE TABLE IF NOT EXISTS fee_logs (
        id SERIAL PRIMARY KEY,
        user_id BIGINT,
        amount NUMERIC,
        amount_usdt NUMERIC,
        sol_price NUMERIC,
        fees_sol NUMERIC,
        fees_usd NUMERIC,
        net_amount NUMERIC,
        net_amount_usdt NUMERIC,
        rules TEXT,
        type TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Table valid_referrals
    await pool.query(`
      CREATE TABLE IF NOT EXISTS valid_referrals (
        id SERIAL PRIMARY KEY,
        referrer_id BIGINT,
        referral_id BIGINT,
        referral_plan TEXT,
        activated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Table deposits
    await pool.query(`
      CREATE TABLE IF NOT EXISTS deposits (
        id SERIAL PRIMARY KEY,
        user_id BIGINT,
        amount NUMERIC,
        amount_usdt NUMERIC,
        payment_id TEXT,
        invoice_id TEXT,
        order_id TEXT,
        payment_url TEXT,
        status TEXT DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Table user_plans pour supporter plusieurs plans
    await pool.query(`
      CREATE TABLE IF NOT EXISTS user_plans (
        id SERIAL PRIMARY KEY,
        user_id BIGINT,
        plan_key TEXT,
        plan_name TEXT,
        price NUMERIC,
        daily_earning NUMERIC,
        activated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        expires_at TIMESTAMP,
        is_active BOOLEAN DEFAULT TRUE,
        total_earned NUMERIC DEFAULT 0
      )
    `);

    console.log('✅ Base de données PostgreSQL initialisée');
  } catch (error) {
    console.error('❌ Erreur initialisation base de données:', error.message);
  }
}

// Initialiser la base de données
initializeDatabase();

// Mise à jour du prix SOL et USDT
async function updatePrices() {
  try {
    const solResponse = await axios.get('https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd', { timeout: 5000 });
    SOL_PRICE = parseFloat(solResponse.data.solana.usd);
    console.log(`📊 Prix SOL mis à jour: $${SOL_PRICE.toFixed(4)}`);
    
    USDT_PRICE = 1.00;
    
    return { sol: SOL_PRICE, usdt: USDT_PRICE };
  } catch (error) {
    console.error('⚠️ Erreur mise à jour prix:', error.message);
    
    try {
      const fallbackResponse = await axios.get('https://api.coinbase.com/v2/prices/SOL-USD/spot', { timeout: 3000 });
      SOL_PRICE = parseFloat(fallbackResponse.data.data.amount);
      console.log(`📊 Prix SOL (Coinbase): $${SOL_PRICE.toFixed(4)}`);
    } catch (fallbackError) {
      console.error('⚠️ Erreur fallback prix:', fallbackError.message);
    }
    
    return { sol: SOL_PRICE, usdt: USDT_PRICE };
  }
}

// Conversion SOL vers USDT
function convertSOLtoUSDT(solAmount) {
  return solAmount * SOL_PRICE;
}

// Conversion USDT vers SOL
function convertUSDTtoSOL(usdtAmount) {
  return usdtAmount / SOL_PRICE;
}

// Mettre à jour les prix toutes les 5 minutes
setInterval(updatePrices, 5 * 60 * 1000);

// Plans d'investissement
const PLANS = {
  free: { 
    name: 'Essai Gratuit',    
    price: 0,    
    daily: 0.005, 
    roi: '350%',
    duration: '14 jours',
    min_withdrawal: 0.02,
    max_withdrawals_per_day: 1,
    requires_upgrade_for_withdrawal: true,
    min_referrals_for_withdrawal: 3,
    min_referral_plan: 'discovery',
    description: '0.005 SOL par jour pendant 14 jours (0.07 SOL total)',
    features: ['✅ Gains quotidiens pendant 14 jours', '✅ Système de parrainage actif', '✅ Support de base', '✅ Retrait après 3 parrainages valides'],
    unlocked: true,
    pairs: 10,
    session_duration: 120
  },
  discovery: { 
    name: 'Découverte 150%',    
    price: 0.1,    
    daily: 0.005, 
    roi: '150%',
    duration: '30 jours',
    min_withdrawal: 0.01,
    max_withdrawals_per_day: 1,
    description: '0.005 SOL par jour',
    features: ['✅ ROI 150%', '✅ Analyse de marché', '✅ Support Telegram', '✅ Retraits quotidiens'],
    unlocked: true,
    pairs: 12,
    session_duration: 150
  },
  basic: { 
    name: 'Basique 150%', 
    price: 0.5,   
    daily: 0.025, 
    roi: '150%',
    duration: '30 jours',
    min_withdrawal: 0.1,
    max_withdrawals_per_day: 1,
    description: '0.025 SOL par jour',
    features: ['✅ ROI 150%', '✅ Support prioritaire', '✅ Analyse de marché', '✅ Retraits quotidiens'],
    unlocked: true,
    pairs: 15,
    session_duration: 180
  },
  starter: { 
    name: 'Starter 150%', 
    price: 1,   
    daily: 0.05, 
    roi: '150%',
    duration: '30 jours',
    min_withdrawal: 0.2,
    max_withdrawals_per_day: 2,
    description: '0.05 SOL par jour',
    features: ['✅ ROI 150%', '✅ Support prioritaire', '✅ Analytics avancés', '✅ 2 retraits/jour'],
    unlocked: true,
    pairs: 18,
    session_duration: 210
  },
  advanced: { 
    name: 'Avancé 150%', 
    price: 1.5,   
    daily: 0.075, 
    roi: '150%',
    duration: '30 jours',
    min_withdrawal: 0.3,
    max_withdrawals_per_day: 2,
    description: '0.075 SOL par jour',
    features: ['✅ ROI 150%', '✅ Support VIP', '✅ Analytics avancés', '✅ 2 retraits/jour'],
    unlocked: true,
    pairs: 22,
    session_duration: 240
  },
  pro: { 
    name: 'Pro 150%',   
    price: 2,  
    daily: 0.10,   
    roi: '150%',
    duration: '30 jours',
    min_withdrawal: 0.5,
    max_withdrawals_per_day: 3,
    description: '0.10 SOL par jour',
    features: ['✅ ROI 150%', '✅ Trading algorithmique', '✅ Signaux VIP', '✅ 3 retraits/jour'],
    unlocked: true,
    pairs: 25,
    session_duration: 270
  },
  expert: { 
    name: 'Expert 150%',   
    price: 4,  
    daily: 0.20,   
    roi: '150%',
    duration: '30 jours',
    min_withdrawal: 1,
    max_withdrawals_per_day: 3,
    description: '0.20 SOL par jour',
    features: ['✅ ROI 150%', '✅ Manager dédié', '✅ Copy Trading', '✅ 3 retraits/jour'],
    unlocked: true,
    pairs: 30,
    session_duration: 300
  },
  vip: { 
    name: 'VIP Global',   
    price: 10,  
    daily: 0.50,  
    roi: '150%',
    duration: '30 jours',
    min_withdrawal: 2,
    max_withdrawals_per_day: 5,
    description: '0.50 SOL par jour',
    features: ['✅ ROI exceptionnel', '✅ Manager dédié', '✅ Copy Trading', '✅ 5 retraits/jour'],
    unlocked: true,
    pairs: 35,
    session_duration: 360
  }
};

// Générer un code de parrainage unique
function generateReferralCode(userId) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const base = userId.toString(36).toUpperCase();
  let code = base;
  
  while (code.length < 6) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  
  return code.substring(0, 6);
}

// Fonctions de base de données
async function getUser(id) {
  try {
    const result = await pool.query('SELECT * FROM users WHERE user_id = $1', [id]);
    return result.rows[0] || null;
  } catch (error) {
    console.error('❌ getUser error pour ID', id, ':', error.message);
    return null;
  }
}

async function getOrCreateUser(id) {
  try {
    let user = await getUser(id);
    
    if (user) {
      if (!user.referral_code) {
        const referralCode = generateReferralCode(id);
        await pool.query('UPDATE users SET referral_code = $1 WHERE user_id = $2', [referralCode, id]);
        user.referral_code = referralCode;
      }
      
      // Vérifier l'expiration du plan gratuit
      if (user.free_plan_activated && user.free_plan_expiry && Date.now() > user.free_plan_expiry) {
        await pool.query('UPDATE users SET free_plan_activated = FALSE WHERE user_id = $1', [id]);
        user.free_plan_activated = false;
      }
      
      return user;
    }
    
    // Créer l'utilisateur s'il n'existe pas
    const referralCode = generateReferralCode(id);
    const client = await pool.connect();
    
    try {
      await client.query('BEGIN');
      
      // D'abord vérifier si l'utilisateur existe déjà (cas de race condition)
      const checkResult = await client.query('SELECT * FROM users WHERE user_id = $1', [id]);
      
      if (checkResult.rows.length > 0) {
        await client.query('ROLLBACK');
        return checkResult.rows[0];
      }
      
      // Créer le nouvel utilisateur
      await client.query(
        'INSERT INTO users (user_id, username, main_balance, referral_code) VALUES ($1, $2, 0, $3)',
        [id, 'user' + id, referralCode]
      );
      
      await client.query('COMMIT');
      
      user = await getUser(id);
      return user;
    } catch (insertError) {
      await client.query('ROLLBACK');
      
      if (insertError.code === '23505') { // Code d'erreur pour violation de contrainte unique
        // L'utilisateur existe déjà, récupérer ses données
        user = await getUser(id);
        return user;
      }
      throw insertError;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('getOrCreateUser error pour ID', id, ':', error.message);
    throw error;
  }
}

async function updateUser(userId, updates) {
  const client = await pool.connect();
  
  try {
    if (!updates || Object.keys(updates).length === 0) return;
    
    await client.query('BEGIN');
    
    const keys = Object.keys(updates);
    const values = Object.values(updates);
    const setClause = keys.map((key, index) => `${key} = $${index + 1}`).join(', ');
    
    const query = `UPDATE users SET ${setClause} WHERE user_id = $${keys.length + 1}`;
    
    await client.query(query, [...values, userId]);
    await client.query('COMMIT');
    
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('updateUser error pour ID', userId, ':', error.message);
    throw error;
  } finally {
    client.release();
  }
}

async function addTransaction(userId, type, amount, description) {
  try {
    const amountUsdt = convertSOLtoUSDT(amount);
    await pool.query(
      'INSERT INTO transactions (user_id, type, amount, amount_usdt, description) VALUES ($1, $2, $3, $4, $5)',
      [userId, type, amount, amountUsdt, description]
    );
  } catch (error) {
    console.error('addTransaction error:', error.message);
    throw error;
  }
}

async function isWalletUnique(wallet, userId) {
  try {
    const result = await pool.query(
      'SELECT user_id FROM users WHERE wallet = $1 AND user_id != $2',
      [wallet, userId || 0]
    );
    return result.rows.length === 0;
  } catch (error) {
    console.error('isWalletUnique error:', error.message);
    return false;
  }
}

// Fonction pour obtenir le solde total
function getTotalBalance(user) {
  return (parseFloat(user.main_balance) || 0) + 
         (parseFloat(user.trading_balance) || 0) + 
         (parseFloat(user.referral_balance) || 0);
}

// Fonction pour obtenir les plans actifs d'un utilisateur
async function getUserActivePlans(userId) {
  try {
    const result = await pool.query(
      'SELECT * FROM user_plans WHERE user_id = $1 AND is_active = TRUE',
      [userId]
    );
    return result.rows;
  } catch (error) {
    console.error('getUserActivePlans error:', error.message);
    return [];
  }
}

// Fonction pour calculer le gain quotidien total de tous les plans
async function getTotalDailyEarning(userId) {
  try {
    const activePlans = await getUserActivePlans(userId);
    let totalDaily = 0;
    
    activePlans.forEach(plan => {
      totalDaily += parseFloat(plan.daily_earning) || 0;
    });
    
    return totalDaily;
  } catch (error) {
    console.error('getTotalDailyEarning error:', error.message);
    return 0;
  }
}

// Vérifier si l'utilisateur peut retirer
async function canUserWithdraw(userId) {
  try {
    const user = await getUser(userId);
    
    if (!user) return { canWithdraw: false, reason: 'Utilisateur non trouvé' };
    
    const activePlans = await getUserActivePlans(userId);
    if (activePlans.length === 0) {
      return { canWithdraw: false, reason: 'Aucun plan actif' };
    }
    
    // Vérifier le plan gratuit
    const freePlan = activePlans.find(p => p.plan_key === 'free');
    if (freePlan) {
      const mainBalance = parseFloat(user.main_balance) || 0;
      const withdrawalCheck = validateWithdrawalAmount(mainBalance, 'free');
      
      if (!withdrawalCheck.valid) {
        return {
          canWithdraw: false,
          reason: withdrawalCheck.reason
        };
      }
      
      const validReferrals = await pool.query(
        'SELECT COUNT(*) as count FROM valid_referrals WHERE referrer_id = $1',
        [userId]
      );
      const count = parseInt(validReferrals.rows[0].count) || 0;
      
      const remaining = 3 - count;
      
      if (remaining <= 0) {
        await updateUser(userId, { free_plan_requirements_met: true });
        return { canWithdraw: true };
      }
      
      return {
        canWithdraw: false,
        reason: `Plan gratuit : vous avez besoin de ${remaining} parrainage(s) supplémentaire(s) (min. plan ${PLANS.free.min_referral_plan}) pour pouvoir retirer`,
        validReferrals: count,
        requiredReferrals: 3
      };
    }
    
    // Pour les plans payants, vérifier les limites de retrait quotidiennes
    const today = new Date().toISOString().split('T')[0];
    if (user.last_daily_withdrawal === today) {
      let maxWithdrawals = 1;
      // Trouver le plan avec le plus de retraits autorisés
      activePlans.forEach(plan => {
        const planConfig = PLANS[plan.plan_key];
        if (planConfig && planConfig.max_withdrawals_per_day > maxWithdrawals) {
          maxWithdrawals = planConfig.max_withdrawals_per_day;
        }
      });
      
      if (user.withdrawal_count_today >= maxWithdrawals) {
        return {
          canWithdraw: false,
          reason: `Vous avez atteint la limite de ${maxWithdrawals} retraits pour aujourd'hui`
        };
      }
    }
    
    return { canWithdraw: true };
  } catch (error) {
    console.error('canUserWithdraw error:', error.message);
    return { canWithdraw: false, reason: 'Erreur système' };
  }
}

// Marquer un parrainage comme valide
async function markReferralAsValid(referrerId, referralId, plan) {
  try {
    const validPlan = PLANS[plan];
    if (!validPlan || validPlan.price <= 0) return false;
    
    const existing = await pool.query(
      'SELECT id FROM valid_referrals WHERE referrer_id = $1 AND referral_id = $2',
      [referrerId, referralId]
    );
    
    if (existing.rows.length > 0) return true;
    
    await pool.query(
      'INSERT INTO valid_referrals (referrer_id, referral_id, referral_plan) VALUES ($1, $2, $3)',
      [referrerId, referralId, plan]
    );
    
    const validCount = await pool.query(
      'SELECT COUNT(*) as count FROM valid_referrals WHERE referrer_id = $1',
      [referrerId]
    );
    
    const count = parseInt(validCount.rows[0].count) || 0;
    await updateUser(referrerId, { valid_referrals: count });
    
    if (count >= 3) {
      const user = await getUser(referrerId);
      if (user) {
        const freePlan = await pool.query(
          'SELECT * FROM user_plans WHERE user_id = $1 AND plan_key = $2 AND is_active = TRUE',
          [referrerId, 'free']
        );
        
        if (freePlan.rows.length > 0) {
          await updateUser(referrerId, { free_plan_requirements_met: true });
          
          try {
            await bot.sendMessage(referrerId,
              `<b>🎉 CONDITIONS REMPLIES !</b>\n\n` +
              `Vous avez maintenant ${count} parrainages valides.\n` +
              `<b>✅ Vous pouvez maintenant retirer vos gains !</b>\n\n` +
              `💰 Allez dans le menu "Wallet" pour effectuer votre premier retrait.`,
              { parse_mode: 'HTML' }
            );
          } catch (error) {
            console.error('Notification error:', error.message);
          }
        }
      }
    }
    
    return true;
  } catch (error) {
    console.error('Error marking referral as valid:', error);
    return false;
  }
}

// Fonctions NowPayments
async function createNowPaymentsInvoice(userId, amountUSD, description = "Achat plan COVESTING") {
  try {
    if (!NOWPAYMENTS_API_KEY) {
      throw new Error('Clé API NowPayments non configurée');
    }
    
    if (!WEBHOOK_DOMAIN) {
      throw new Error('Domaine webhook non configuré');
    }
    
    const timestamp = Date.now();
    const randomSuffix = Math.floor(Math.random() * 1000);
    const orderId = `plan_${userId}_${timestamp}_${randomSuffix}`;
    
    const cleanWebhookDomain = WEBHOOK_DOMAIN.replace(/\/+$/, '');
    const webhookUrl = `${cleanWebhookDomain}/nowpayments-webhook`;
    
    const payload = {
      price_amount: amountUSD.toFixed(8),
      price_currency: 'usd',
      pay_currency: 'sol',
      ipn_callback_url: webhookUrl,
      order_id: orderId,
      order_description: description,
      success_url: `https://t.me/${BOT_USERNAME}?start=payment_success`,
      cancel_url: `https://t.me/${BOT_USERNAME}?start=payment_cancel`,
      partially_paid_url: `https://t.me/${BOT_USERNAME}?start=payment_partial`,
      is_fixed_rate: true,
      is_fee_paid_by_user: true
    };
    
    console.log('📤 Création facture NowPayments:', payload);
    
    const response = await axios.post(
      'https://api.nowpayments.io/v1/invoice',
      payload,
      {
        headers: {
          'x-api-key': NOWPAYMENTS_API_KEY,
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        timeout: 30000
      }
    );
    
    if (!response.data || !response.data.id) {
      throw new Error('Réponse NowPayments invalide');
    }
    
    const invoiceData = response.data;
    
    return {
      id: invoiceData.id,
      payment_id: invoiceData.id,
      invoice_id: invoiceData.id,
      order_id: invoiceData.order_id,
      invoice_url: invoiceData.invoice_url,
      payment_url: invoiceData.invoice_url,
      price_amount: invoiceData.price_amount,
      price_currency: invoiceData.price_currency,
      pay_currency: invoiceData.pay_currency,
      created_at: invoiceData.created_at,
      payment_status: 'pending'
    };
    
  } catch (error) {
    console.error('❌ Erreur création facture NowPayments:', error.message);
    
    if (error.response) {
      console.error('Response data:', error.response.data);
      if (error.response.status === 401) {
        throw new Error('Clé API NowPayments invalide');
      } else if (error.response.status === 400) {
        let errorMsg = error.response.data.message || JSON.stringify(error.response.data);
        throw new Error(`Requête invalide: ${errorMsg}`);
      }
    }
    
    throw new Error(`Erreur: ${error.message}`);
  }
}

async function checkNowPaymentsPayment(paymentId) {
  try {
    if (!NOWPAYMENTS_API_KEY) {
      throw new Error('NowPayments API non configuré');
    }
    
    console.log(`🔍 Vérification paiement ID: ${paymentId}`);
    
    try {
      const response = await axios.get(
        `https://api.nowpayments.io/v1/payment/${paymentId}`,
        {
          headers: {
            'x-api-key': NOWPAYMENTS_API_KEY,
            'Content-Type': 'application/json'
          },
          timeout: 10000
        }
      );
      
      console.log('✅ Statut paiement:', response.data.payment_status);
      return response.data;
    } catch (paymentError) {
      try {
        const invoiceResponse = await axios.get(
          `https://api.nowpayments.io/v1/invoice/${paymentId}`,
          {
            headers: {
              'x-api-key': NOWPAYMENTS_API_KEY,
              'Content-Type': 'application/json'
            },
            timeout: 10000
          }
        );
        
        console.log('✅ Statut facture:', invoiceResponse.data);
        return invoiceResponse.data;
      } catch (invoiceError) {
        throw new Error(`Impossible de vérifier le statut pour ID: ${paymentId}`);
      }
    }
  } catch (error) {
    console.error('❌ Erreur vérification NowPayments:', error.message);
    throw error;
  }
}

// Fonctions frais dynamiques
function calculateDynamicFees(amountSOL) {
  let feesSOL;
  
  if (amountSOL <= 0.1) {
    feesSOL = 0.001;
  } else if (amountSOL <= 0.5) {
    feesSOL = 0.002;
  } else if (amountSOL <= 1) {
    feesSOL = 0.003;
  } else {
    feesSOL = 0.005;
  }
  
  const netAmountSOL = amountSOL - feesSOL;
  
  if (netAmountSOL < MIN_NET_AMOUNT) {
    const requiredFeesSOL = amountSOL - MIN_NET_AMOUNT;
    feesSOL = Math.min(Math.max(requiredFeesSOL, 0.001), 0.005);
  }
  
  const finalNetAmountSOL = amountSOL - feesSOL;
  
  return {
    feesSOL,
    feesUSD: feesSOL * SOL_PRICE,
    netAmountSOL: finalNetAmountSOL,
    netAmountUSD: finalNetAmountSOL * SOL_PRICE,
    conversionRate: SOL_PRICE,
    solPrice: SOL_PRICE,
    rulesApplied: {
      minNetAmount: MIN_NET_AMOUNT,
      feeStructure: amountSOL <= 0.1 ? '0.001 SOL' : 
                   amountSOL <= 0.5 ? '0.002 SOL' : 
                   amountSOL <= 1 ? '0.003 SOL' : '0.005 SOL (max)'
    }
  };
}

function validateWithdrawalAmount(amountSOL, userPlan) {
  const plan = PLANS[userPlan] || PLANS.free;
  const minWithdraw = plan.min_withdrawal || MIN_WITHDRAW;
  
  const fees = calculateDynamicFees(amountSOL);
  
  if (amountSOL < minWithdraw) {
    return {
      valid: false,
      reason: `<b>❌ Montant minimum pour votre plan:</b> ${minWithdraw} SOL`,
      minAmount: minWithdraw
    };
  }
  
  if (fees.netAmountSOL < MIN_NET_AMOUNT) {
    const minGrossAmount = MIN_NET_AMOUNT + minWithdraw;
    return {
      valid: false,
      reason: `<b>❌ Après frais (${fees.feesSOL} SOL), vous recevrez seulement ${fees.netAmountSOL.toFixed(4)} SOL.</b>\n💡 Minimum requis après frais: ${MIN_NET_AMOUNT} SOL\n💰 Retirez au moins ${Math.max(minGrossAmount, minWithdraw).toFixed(4)} SOL`,
      minGrossAmount: Math.max(minGrossAmount, minWithdraw)
    };
  }
  
  return {
    valid: true,
    fees: fees,
    message: `<b>✅ Montant valide.</b> Frais: ${fees.feesSOL} SOL ($${fees.feesUSD.toFixed(4)})\n💰 Net à recevoir: ${fees.netAmountSOL.toFixed(4)} SOL ($${fees.netAmountUSD.toFixed(4)})`
  };
}

// Fonctions Solana
async function sendSOLWithLowFees(toAddress, amountSOL) {
  try {
    console.log(`[SOLANA] Envoi de ${amountSOL} SOL à ${toAddress}`);
    
    if (!connection || !walletKeypair) {
      throw new Error('Configuration Solana manquante');
    }
    
    let recipientPublicKey;
    try {
      recipientPublicKey = new PublicKey(toAddress);
    } catch (error) {
      throw new Error(`Adresse Solana invalide: ${toAddress}`);
    }
    
    const walletAddress = walletKeypair.publicKey;
    const solBalance = await connection.getBalance(walletAddress);
    const solBalanceSOL = solBalance / LAMPORTS_PER_SOL;
    
    const requiredBalance = amountSOL + 0.000005;
    
    if (solBalanceSOL < requiredBalance) {
      throw new Error(`Solde SOL insuffisant: ${solBalanceSOL.toFixed(4)} SOL`);
    }
    
    const amountLamports = Math.floor(amountSOL * LAMPORTS_PER_SOL);
    
    const transaction = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: walletAddress,
        toPubkey: recipientPublicKey,
        lamports: amountLamports,
      })
    );
    
    const signature = await sendAndConfirmTransaction(
      connection,
      transaction,
      [walletKeypair],
      {
        commitment: 'confirmed',
        preflightCommitment: 'confirmed'
      }
    );
    
    console.log(`[SOLANA] ✅ Transaction envoyée! Signature: ${signature}`);
    
    let actualFeesSOL = 0.000005;
    const txDetails = await connection.getTransaction(signature, {
      commitment: 'confirmed',
      maxSupportedTransactionVersion: 0
    });
    
    if (txDetails && txDetails.meta) {
      actualFeesSOL = txDetails.meta.fee / LAMPORTS_PER_SOL;
    }
    
    return {
      txid: signature,
      feesSOL: actualFeesSOL,
      feesUSD: actualFeesSOL * SOL_PRICE,
      netAmountSOL: amountSOL - actualFeesSOL,
      netAmountUSD: (amountSOL - actualFeesSOL) * SOL_PRICE
    };
    
  } catch (error) {
    console.error('[SOLANA] Erreur:', error.message);
    throw new Error(`SOLANA: ${error.message}`);
  }
}

// Fonctions admin
async function notifyAdmin(message) {
  if (ADMIN_ID) {
    try {
      await bot.sendMessage(ADMIN_ID, truncateMessage(message), { parse_mode: 'HTML' });
    } catch (error) {
      console.error('Erreur notification admin:', error.message);
    }
  }
}

// Simulation de trading
async function showTradingProgress(chatId, messageId, totalDaily, pairs, session_duration) {
  try {
    let totalGain = 0;
    let message = `<b>🤖 SESSION DE TRADING EN COURS ⚡</b>\n\n`;
    
    const totalTrades = Math.floor(session_duration / 15);
    const averageGainPerTrade = totalDaily / totalTrades;
    
    const tradingPairs = [
      'BTC/SOL', 'ETH/SOL', 'SOL/USDC', 'BNB/SOL', 'XRP/SOL', 
      'ADA/SOL', 'DOGE/SOL', 'DOT/SOL', 'LINK/SOL', 'MATIC/SOL',
      'AVAX/SOL', 'ATOM/SOL', 'UNI/SOL', 'AAVE/SOL', 'ALGO/SOL',
      'NEAR/SOL', 'FTM/SOL', 'SAND/SOL', 'MANA/SOL', 'GALA/SOL',
      'AXS/SOL', 'APE/SOL', 'CHZ/SOL', 'ENJ/SOL', 'BAT/SOL'
    ].slice(0, pairs);
    
    for (let i = 0; i < totalTrades; i++) {
      const coin = tradingPairs[Math.floor(Math.random() * tradingPairs.length)];
      const direction = Math.random() > 0.5 ? '🔼 LONG' : '🔽 SHORT';
      
      let result, emoji;
      
      if (Math.random() < 0.25) {
        result = '🔴 PERTE';
        emoji = '🔻';
      } else {
        result = '🟢 PROFIT';
        emoji = '📈';
      }
      
      const tradeGain = (averageGainPerTrade * (1 + (Math.random() * 0.4 - 0.2)));
      const gainAmount = result === '🟢 PROFIT' ? tradeGain : -tradeGain * 0.3;
      
      totalGain += gainAmount;
      
      message += `${emoji} <b>TRADE ${i+1}:</b> ${coin} ${direction}\n`;
      message += `   Gain: ${gainAmount >= 0 ? '+' : ''}${gainAmount.toFixed(5)} SOL\n`;
      message += `   Résultat: ${result}\n\n`;
      
      const progress = Math.round(((i + 1) / totalTrades) * 100);
      const progressBar = `[${'█'.repeat(Math.floor(progress / 5))}${'░'.repeat(20 - Math.floor(progress / 5))}] ${progress}%`;
      
      let progressMessage = message + `\n<b>📊 PROGRESSION:</b> ${progressBar}\n<b>💰 GAIN ACTUEL:</b> ${totalGain.toFixed(5)} SOL\n<b>⏱️ TEMPS RESTANT:</b> ${Math.floor((session_duration - (i * 15)) / 60)}m ${(session_duration - (i * 15)) % 60}s`;
      
      try {
        await bot.editMessageText(progressMessage, {
          chat_id: chatId,
          message_id: messageId,
          parse_mode: 'HTML'
        });
      } catch (error) {
        // Ignorer les erreurs d'édition
      }
      
      await new Promise(resolve => setTimeout(resolve, 15000));
    }
    
    if (totalGain < totalDaily * 0.8) {
      totalGain = totalDaily * 0.8 + (Math.random() * totalDaily * 0.4);
    }
    
    if (totalGain > totalDaily * 1.5) {
      totalGain = totalDaily * 1.2;
    }
    
    return totalGain;
  } catch (error) {
    console.error('showTradingProgress error:', error.message);
    return totalDaily;
  }
}

// Fonction pour calculer les paramètres de trading totaux
async function calculateTotalTradingParams(userId) {
  const activePlans = await getUserActivePlans(userId);
  let totalDaily = 0;
  let totalPairs = 0;
  let totalSessionDuration = 0;
  
  activePlans.forEach(plan => {
    totalDaily += parseFloat(plan.daily_earning) || 0;
    const planConfig = PLANS[plan.plan_key];
    if (planConfig) {
      totalPairs = Math.max(totalPairs, planConfig.pairs);
      totalSessionDuration = Math.max(totalSessionDuration, planConfig.session_duration);
    }
  });
  
  // Si aucun plan payant, utiliser les valeurs du plan gratuit
  if (totalDaily === 0) {
    totalDaily = PLANS.free.daily;
    totalPairs = PLANS.free.pairs;
    totalSessionDuration = PLANS.free.session_duration;
  }
  
  return { totalDaily, totalPairs, totalSessionDuration };
}

// Fonction pour envoyer des notifications motivationnelles
async function sendMotivationalNotifications() {
  try {
    const users = await pool.query(
      'SELECT user_id, username, last_notification_sent, notification_count FROM users WHERE waitlist_access_granted = TRUE'
    );
    
    const now = new Date();
    const dayOfWeek = now.getDay(); // 0 = Dimanche, 1 = Lundi, etc.
    const dayOfMonth = now.getDate();
    const month = now.getMonth() + 1; // 0 = Janvier
    
    // Messages motivationnels selon le jour
    let message = '';
    let emoji = '💡';
    
    // Messages pour début de semaine (Lundi)
    if (dayOfWeek === 1) {
      message = `<b>🚀 NOUVELLE SEMAINE, NOUVELLES OPPORTUNITÉS !</b>\n\n`;
      message += `Le lundi est le jour parfait pour relancer vos investissements !\n`;
      message += `💰 <b>Action du jour :</b> Activez une session de trading pour démarrer la semaine en beauté !\n\n`;
      message += `🎯 <i>Rappel : Les marchés sont dynamiques en début de semaine, profitez-en !</i>`;
      emoji = '🚀';
    }
    // Messages pour fin de semaine (Vendredi)
    else if (dayOfWeek === 5) {
      message = `<b>🎉 FIN DE SEMAINE APPROCHANTE !</b>\n\n`;
      message += `C'est bientôt le week-end ! Avez-vous atteint vos objectifs d'investissement ?\n`;
      message += `💰 <b>Conseil :</b> Planifiez vos retraits avant le week-end pour profiter pleinement !\n\n`;
      message += `🏖️ <i>Un portefeuille qui travaille pendant que vous vous reposez, c'est l'idéal !</i>`;
      emoji = '🎉';
    }
    // Messages pour début de mois
    else if (dayOfMonth === 1) {
      message = `<b>📅 NOUVEAU MOIS, NOUVEAUX OBJECTIFS !</b>\n\n`;
      message += `Le mois ${month} commence avec de belles opportunités !\n`;
      message += `💰 <b>Objectif du mois :</b> Augmentez vos investissements de 20% ce mois-ci !\n\n`;
      message += `📈 <i>Les statistiques montrent que les débuts de mois sont propices aux gains !</i>`;
      emoji = '📅';
    }
    // Messages pour fin de mois
    else if (dayOfMonth >= 28) {
      message = `<b>💰 FIN DU MOIS - BILAN DES PERFORMANCES</b>\n\n`;
      message += `Le mois se termine bientôt ! Avez-vous atteint vos objectifs ?\n`;
      message += `📊 <b>À faire :</b> Vérifiez vos performances et planifiez le mois prochain !\n\n`;
      message += `🎯 <i>Un bon bilan mène à de meilleures décisions d'investissement !</i>`;
      emoji = '💰';
    }
    // Messages pour jours fériés ou spéciaux
    else if (month === 12 && dayOfMonth >= 20) {
      message = `<b>🎄 JOYEUX NOËL & BONNES FÊTES !</b>\n\n`;
      message += `Les fêtes de fin d'année approchent ! C'est le moment idéal pour :\n`;
      message += `🎁 <b>Offrir :</b> Partagez votre lien de parrainage comme cadeau intelligent !\n`;
      message += `💰 <b>Investir :</b> Profitez des marchés festifs !\n\n`;
      message += `✨ <i>Que la magie des fêtes remplisse votre portefeuille !</i>`;
      emoji = '🎄';
    }
    else if (month === 1 && dayOfMonth === 1) {
      message = `<b>🎆 BONNE ANNÉE 202${now.getFullYear().toString().slice(-1)} !</b>\n\n`;
      message += `Nouvelle année, nouvelles résolutions financières !\n`;
      message += `💰 <b>Résolution :</b> Doublez vos investissements cette année !\n`;
      message += `🎯 <b>Objectif :</b> Atteindre l'indépendance financière !\n\n`;
      message += `🚀 <i>Que cette année soit celle de votre succès financier !</i>`;
      emoji = '🎆';
    }
    // Messages génériques
    else {
      const genericMessages = [
        {
          message: `<b>📈 LE MARCHÉ VOUS ATTEND !</b>\n\nLes opportunités de trading sont excellentes en ce moment !\n💰 <b>Astuce :</b> Lancez une session de trading pour profiter de la dynamique actuelle !`,
          emoji: '📈'
        },
        {
          message: `<b>💎 VOTRE POTENTIEL EST INFINI !</b>\n\nN'oubliez pas que chaque petit investissement compte !\n🚀 <b>Rappel :</b> Les plans d'investissement vous aident à croître régulièrement !`,
          emoji: '💎'
        },
        {
          message: `<b>🤝 LE PARRAINAGE RAPPORTE !</b>\n\nAvez-vous partagé votre lien de parrainage aujourd'hui ?\n👥 <b>Bonus :</b> Chaque nouveau membre peut vous rapporter jusqu'à 10% !`,
          emoji: '🤝'
        },
        {
          message: `<b>⚡ NE MANQUEZ PAS VOTRE SESSION QUOTIDIENNE !</b>\n\nVos robots de trading sont prêts à travailler pour vous !\n🤖 <b>Action :</b> Lancez une session de trading maintenant !`,
          emoji: '⚡'
        }
      ];
      
      let randomMsg = genericMessages[Math.floor(Math.random() * genericMessages.length)];
      message = randomMsg.message;
      emoji = randomMsg.emoji;
    }
    
    // Ajouter le bouton d'action
    message += `\n\n${emoji} <b>PASSER À L'ACTION :</b>`;
    
    for (const user of users.rows) {
      try {
        const lastSent = new Date(user.last_notification_sent);
        const hoursSinceLast = (now - lastSent) / (1000 * 60 * 60);
        
        // Envoyer une notification toutes les 4-8 heures
        if (hoursSinceLast >= 4 + Math.random() * 4) {
          const buttons = {
            reply_markup: {
              inline_keyboard: [
                [{ text: '🤖 TRADER MAINTENANT', callback_data: 'trading_menu' }],
                [{ text: '💰 VOIR MES PLANS', callback_data: 'my_plans' }],
                [{ text: '👥 PARRAINER', callback_data: 'referral_menu' }]
              ]
            }
          };
          
          await bot.sendMessage(user.user_id, message, {
            parse_mode: 'HTML',
            ...buttons
          });
          
          await updateUser(user.user_id, {
            last_notification_sent: now,
            notification_count: (user.notification_count || 0) + 1
          });
          
          // Attendre 100ms entre chaque envoi pour éviter les limites
          await new Promise(resolve => setTimeout(resolve, 100));
        }
      } catch (error) {
        console.error(`Erreur notification user ${user.user_id}:`, error.message);
      }
    }
    
    console.log(`📨 Notifications motivationnelles envoyées à ${users.rows.length} utilisateurs`);
  } catch (error) {
    console.error('Erreur sendMotivationalNotifications:', error.message);
  }
}

// Lancer les notifications toutes les heures
setInterval(sendMotivationalNotifications, 60 * 60 * 1000);

// ==================== GESTION DES ÉTATS D'ENTRÉE ====================
const userStates = {};

// Fonction pour définir l'état d'un utilisateur
function setUserState(userId, state, data = {}) {
  userStates[userId] = { state, data, timestamp: Date.now() };
}

// Fonction pour obtenir l'état d'un utilisateur
function getUserState(userId) {
  const state = userStates[userId];
  if (state && Date.now() - state.timestamp < 30 * 60 * 1000) { // 30 minutes timeout
    return state;
  }
  delete userStates[userId];
  return null;
}

// Fonction pour effacer l'état d'un utilisateur
function clearUserState(userId) {
  delete userStates[userId];
}

// ==================== COMMANDES ====================
// Commande /start
bot.onText(/\/start(?:\s+(.+))?/, async (msg, match) => {
  try {
    const chatId = msg.chat.id;
    const args = match[1] || '';
    
    await getOrCreateUser(chatId);
    
    if (chatId === ADMIN_ID) {
      await updateUser(chatId, {
        waitlist_access_granted: true,
        free_plan_requirements_met: true
      });
      await showMainMenu(chatId);
      return;
    }
    
    // Vérifier le code d'accès
    if (args) {
      const cleanArgs = args.toUpperCase();
      
      // Vérifier si c'est un code de parrainage
      const referrerUser = await pool.query(
        'SELECT * FROM users WHERE referral_code = $1',
        [cleanArgs]
      );
      
      if (referrerUser.rows.length > 0) {
        const referrerId = referrerUser.rows[0].user_id;
        const currentUser = await getUser(chatId);
        
        if (currentUser && currentUser.referrer) {
          await bot.sendMessage(chatId, '❌ Vous avez déjà utilisé un code de parrainage');
        } else {
          await updateUser(chatId, {
            referrer: referrerId,
            access_code_used: cleanArgs,
            waitlist_access_granted: true
          });
          
          await pool.query(
            'UPDATE users SET referrals = referrals + 1 WHERE user_id = $1',
            [referrerId]
          );
          
          let welcomeMsg = `<b>✅ CODE DE PARRAINAGE VALIDÉ ! ACCÈS IMMÉDIAT ACCORDÉ.</b>\n\n`;
          welcomeMsg += `👥 <b>Parrain:</b> ID ${referrerId}\n`;
          welcomeMsg += `🎁 <b>Bonus:</b> Vous recevrez 10% des achats de votre parrain\n\n`;
          welcomeMsg += `🚀 <i>Bienvenue dans la communauté COVESTING !</i>`;
          
          await bot.sendMessage(chatId, welcomeMsg, { parse_mode: 'HTML' });
          await showAccessApproved(chatId, null);
          
          // Notifier le parrain
          try {
            await bot.sendMessage(referrerId, 
              `<b>🎉 NOUVEAU PARRAINAGE !</b>\n\n` +
              `👤 <b>Nouveau membre:</b> ${msg.from.first_name || 'Nouvel utilisateur'}\n` +
              `📊 <b>Total parrainages:</b> +1\n\n` +
              `💰 <b>Vous gagnerez 10% lorsqu'il effectuera un dépôt !</b>`,
              { parse_mode: 'HTML' }
            );
          } catch (error) {
            console.error('Erreur notification parrain:', error.message);
          }
        }
        return;
      }
    }
    
    const user = await getUser(chatId);
    
    if (user && user.waitlist_access_granted) {
      await showMainMenu(chatId);
      return;
    }
    
    // Afficher l'écran d'accueil avec file d'attente
    await showWaitlistScreen(chatId);
    
  } catch (error) {
    console.error('/start error:', error);
    await bot.sendMessage(msg.chat.id, '❌ Une erreur est survenue. Veuillez réessayer.');
  }
});

// Gestion des messages texte (pour les états)
bot.on('message', async (msg) => {
  try {
    const chatId = msg.chat.id;
    const text = msg.text;
    
    if (!text || text.startsWith('/')) {
      return;
    }
    
    const userState = getUserState(chatId);
    
    if (userState) {
      switch(userState.state) {
        case 'waiting_wallet_address':
          await processWalletAddress(chatId, text);
          break;
          
        case 'waiting_withdrawal_amount':
          await processWithdrawalAmount(chatId, text);
          break;
          
        case 'waiting_access_code':
          await processAccessCode(chatId, text);
          break;
          
        default:
          clearUserState(chatId);
          break;
      }
      return;
    }
    
    // Vérifier si c'est un code d'accès sans état
    const user = await getUser(chatId);
    if (!user.waitlist_access_granted && text && text.length <= 10) {
      await processAccessCode(chatId, text);
    }
    
  } catch (error) {
    console.error('Message handler error:', error.message);
  }
});

// ==================== FONCTIONS D'ÉTATS ====================

async function processWalletAddress(chatId, walletAddress) {
  try {
    const walletAddressClean = walletAddress.trim();
    
    if (!walletAddressClean || walletAddressClean.length < 32 || walletAddressClean.length > 44) {
      await bot.sendMessage(chatId,
        `<b>❌ ADRESSE SOLANA INVALIDE</b>\n\n` +
        `L'adresse Solana doit comporter entre 32 et 44 caractères.\n` +
        `<code>So11111111111111111111111111111111111111112</code>\n\n` +
        `<b>🔍 Comment trouver mon adresse Solana ?</b>\n` +
        `1. Ouvrez votre wallet (Phantom, Solflare, etc.)\n` +
        `2. Cliquez sur "Receive"\n` +
        `3. Copiez l'adresse qui commence par "So1..."\n\n` +
        `<i>Veuillez réessayer :</i>`,
        { parse_mode: 'HTML' }
      );
      return;
    }
    
    const isUnique = await isWalletUnique(walletAddressClean, chatId);
    if (!isUnique) {
      await bot.sendMessage(chatId,
        `<b>❌ ADRESSE DÉJÀ UTILISÉE</b>\n\n` +
        `Cette adresse Solana est déjà associée à un autre compte.\n` +
        `Veuillez utiliser une adresse différente.\n\n` +
        `<i>Veuillez réessayer avec une autre adresse :</i>`,
        { parse_mode: 'HTML' }
      );
      return;
    }
    
    await updateUser(chatId, { wallet: walletAddressClean });
    await addTransaction(chatId, 'wallet_update', 0, `Wallet Solana configuré: ${walletAddressClean.substring(0, 15)}...`);
    
    let successMessage = `<b>✅ WALLET SOLANA CONFIGURÉ AVEC SUCCÈS !</b>\n\n` +
      `<b>📍 Votre adresse :</b>\n<code>${walletAddressClean}</code>\n\n` +
      `<b>🔒 Sécurité :</b>\n` +
      `• Cette adresse sera utilisée pour tous vos retraits\n` +
      `• Vérifiez bien l'adresse avant de confirmer\n` +
      `• Les retraits sont irréversibles\n\n` +
      `<b>💰 Vous pouvez maintenant :</b>\n` +
      `✅ Effectuer des retraits\n` +
      `✅ Recevoir vos gains\n` +
      `✅ Sécuriser vos fonds`;
    
    const buttons = {
      reply_markup: {
        inline_keyboard: [
          [{ text: '🏦 FAIRE UN RETRAIT', callback_data: 'make_withdrawal' }],
          [{ text: '💼 MON PORTEFEUILLE', callback_data: 'wallet_menu' }],
          [{ text: '🏠 MENU PRINCIPAL', callback_data: 'main_menu' }]
        ]
      }
    };
    
    await bot.sendMessage(chatId, successMessage, { parse_mode: 'HTML', ...buttons });
    clearUserState(chatId);
    
  } catch (error) {
    console.error('processWalletAddress error:', error.message);
    await bot.sendMessage(chatId,
      `<b>❌ ERREUR DE CONFIGURATION</b>\n\n` +
      `Impossible de configurer votre wallet Solana.\n` +
      `Veuillez réessayer avec une adresse valide.`,
      { parse_mode: 'HTML' }
    );
  }
}

async function processWithdrawalAmount(chatId, text) {
  try {
    const amount = parseFloat(text);
    
    if (isNaN(amount) || amount <= 0) {
      await bot.sendMessage(chatId,
        `<b>❌ MONTANT INVALIDE</b>\n\n` +
        `Veuillez entrer un montant numérique valide (ex: 0.1)\n\n` +
        `<i>Veuillez réessayer :</i>`,
        { parse_mode: 'HTML' }
      );
      return;
    }
    
    await requestWithdrawalWithFees(chatId, amount);
    clearUserState(chatId);
    
  } catch (error) {
    console.error('processWithdrawalAmount error:', error.message);
    await bot.sendMessage(chatId, '❌ Erreur lors du traitement du retrait.');
  }
}

async function processAccessCode(chatId, code) {
  try {
    const cleanCode = code.toUpperCase().trim();
    
    const referrerUser = await pool.query(
      'SELECT * FROM users WHERE referral_code = $1',
      [cleanCode]
    );
    
    if (referrerUser.rows.length === 0) {
      await bot.sendMessage(chatId,
        `<b>❌ CODE D'ACCÈS INVALIDE</b>\n\n` +
        `Le code "${cleanCode}" n'existe pas.\n\n` +
        `<i>Veuillez vérifier et réessayer :</i>`,
        { parse_mode: 'HTML' }
      );
      return;
    }
    
    const referrerId = referrerUser.rows[0].user_id;
    const currentUser = await getUser(chatId);
    
    if (currentUser && currentUser.referrer) {
      await bot.sendMessage(chatId, '❌ Vous avez déjà utilisé un code d\'accès');
      return;
    }
    
    await updateUser(chatId, {
      referrer: referrerId,
      access_code_used: cleanCode,
      waitlist_access_granted: true
    });
    
    await pool.query(
      'UPDATE users SET referrals = referrals + 1 WHERE user_id = $1',
      [referrerId]
    );
    
    let welcomeMsg = `<b>✅ CODE D'ACCÈS VALIDÉ ! ACCÈS IMMÉDIAT ACCORDÉ.</b>\n\n`;
    welcomeMsg += `👥 <b>Parrain:</b> ID ${referrerId}\n`;
    welcomeMsg += `🎁 <b>Bonus:</b> Vous recevrez 10% des achats de votre parrain\n\n`;
    welcomeMsg += `🚀 <i>Bienvenue dans la communauté COVESTING !</i>`;
    
    await bot.sendMessage(chatId, welcomeMsg, { parse_mode: 'HTML' });
    await showAccessApproved(chatId, null);
    
    // Notifier le parrain
    try {
      await bot.sendMessage(referrerId, 
        `<b>🎉 NOUVEAU PARRAINAGE !</b>\n\n` +
        `👤 <b>Nouveau membre:</b> ID ${chatId}\n` +
        `📊 <b>Total parrainages:</b> +1\n\n` +
        `💰 <b>Vous gagnerez 10% lorsqu'il effectuera un dépôt !</b>`,
        { parse_mode: 'HTML' }
      );
    } catch (error) {
      console.error('Erreur notification parrain:', error.message);
    }
    
    clearUserState(chatId);
    
  } catch (error) {
    console.error('processAccessCode error:', error.message);
    await bot.sendMessage(chatId, '❌ Erreur lors de la validation du code.');
  }
}

// ==================== FONCTIONS D'AFFICHAGE ====================

async function showWaitlistScreen(chatId) {
  try {
    // Générer une position aléatoire dans la file d'attente
    const waitlistPosition = Math.floor(Math.random() * 1000) + 25000;
    const waitlistJoinedAt = Date.now();
    
    await updateUser(chatId, {
      waitlist_position: waitlistPosition,
      waitlist_joined_at: waitlistJoinedAt,
      waitlist_access_granted: false
    });
    
    let waitlistMessage = `<b>🚀 Vous êtes actuellement #${waitlistPosition} sur la liste d'attente REAPER !</b>\n\n`;
    waitlistMessage += `⏰ <b>Accès accordé dans :</b> 1h 59m 60s\n\n`;
    waitlistMessage += `🔑 <b>Vous avez un code d'accès ?</b>\n`;
    waitlistMessage += `Utilisez simplement le bouton ci-dessous pour obtenir un accès instantané.\n\n`;
    waitlistMessage += `👇 <i>Sélectionnez une option :</i>`;
    
    const buttons = {
      reply_markup: {
        inline_keyboard: [
          [{ text: '🎟️ Rejoindre la file', callback_data: 'join_waitlist' }],
          [{ text: '🔑 Entrer code d\'accès', callback_data: 'enter_access_code' }],
          [{ text: '🔄 Actualiser', callback_data: 'refresh_waitlist' }]
        ]
      }
    };
    
    await bot.sendMessage(chatId, waitlistMessage, { parse_mode: 'HTML', ...buttons });
    
  } catch (error) {
    console.error('showWaitlistScreen error:', error.message);
  }
}

async function showAccessCodeInput(chatId, messageId) {
  try {
    setUserState(chatId, 'waiting_access_code');
    
    let message = `<b>🔑 CODE D'ACCÈS</b>\n\n`;
    message += `Veuillez entrer votre code d'accès :`;
    
    await bot.editMessageText(message, {
      chat_id: chatId,
      message_id: messageId,
      parse_mode: 'HTML'
    });
  } catch (error) {
    console.error('showAccessCodeInput error:', error.message);
  }
}

async function showAccessApproved(chatId, messageId) {
  try {
    let message = `<b>🎉 Félicitations ! Votre code d'accès a été approuvé avec succès ! 🎉</b>\n\n`;
    message += `👋 Bienvenue sur <b>COVESTING INVEST</b>, votre plateforme d'investissement crypto de confiance.\n\n`;
    message += `💼 <b>Investissez facilement</b> dans des opportunités crypto structurées, surveillez votre performance en temps réel, réinvestissez vos profits, et demandez des retraits en toute transparence — le tout depuis un seul endroit.\n\n`;
    message += `<b>🟢 Accès Accordé :</b> COVESTING INVEST\n\n`;
    message += `📌 Pour commencer en douceur, n'oubliez pas d'explorer les ressources ci-dessous et de rejoindre notre chaîne de support :\n\n`;
    message += `🔗 ${COMMUNITY_LINK}\n`;
    message += `📘 Guide d'investissement\n`;
    message += `▶️ Tutoriels\n\n`;
    message += `👇 <b>Prêt à commencer ?</b>\n`;
    message += `Appuyez sur <b>Continuer</b> ci-dessous pour commencer à utiliser COVESTING INVEST 🚀`;

    const buttons = {
      reply_markup: {
        inline_keyboard: [
          [{ text: '➡️ Continuer', callback_data: 'continue_to_bot' }]
        ]
      }
    };

    if (messageId) {
      await bot.editMessageText(message, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: buttons.reply_markup,
        parse_mode: 'HTML'
      });
    } else {
      await bot.sendMessage(chatId, message, { parse_mode: 'HTML', ...buttons });
    }
  } catch (error) {
    console.error('showAccessApproved error:', error.message);
  }
}

async function showMainMenu(chatId, messageId = null) {
  try {
    const user = await getOrCreateUser(chatId);
    const totalSOL = getTotalBalance(user);
    const totalUSDT = convertSOLtoUSDT(totalSOL);
    const activePlans = await getUserActivePlans(chatId);
    
    let planNames = 'Aucun plan';
    if (activePlans.length > 0) {
      planNames = activePlans.map(p => PLANS[p.plan_key].name).join(', ');
    }

    const buttons = [
      [{ text: `💰 Solde: ${totalSOL.toFixed(4)} SOL ($${totalUSDT.toFixed(2)})`, callback_data: 'show_balance' }],
      [{ text: '📊 Tableau de bord', callback_data: 'dashboard' }],
      [
        { text: '🎯 Plans', callback_data: 'plans_menu' },
        { text: '💼 Wallet', callback_data: 'wallet_menu' }
      ],
      [
        { text: '👥 Parrainage', callback_data: 'referral_menu' },
        { text: '🤖 Trading', callback_data: 'trading_menu' }
      ],
      [
        { text: '📈 Mes invest.', callback_data: 'my_investments' },
        { text: '🏦 Mes retraits', callback_data: 'withdrawal_history' }
      ],
      [{ text: 'ℹ️ Aide & Support', callback_data: 'help_support' }]
    ];
    
    if (chatId === ADMIN_ID) {
      buttons.push([{ text: '👑 Admin Panel', callback_data: 'admin_panel' }]);
    }

    let statusMessage = '';
    if (user.withdrawal_status === 'pending') {
      statusMessage = `\n⏳ <b>Retrait en attente:</b> ${parseFloat(user.withdrawal_pending).toFixed(4)} SOL`;
    }

    let freePlanExpired = '';
    if (user.free_plan_activated && user.free_plan_expiry && Date.now() > user.free_plan_expiry) {
      freePlanExpired = `\n⚠️ <b>Votre essai gratuit a expiré ! Mettez à niveau pour continuer à gagner.</b>`;
    }
    
    let referralStatus = '';
    if (activePlans.find(p => p.plan_key === 'free') && !user.free_plan_requirements_met) {
      const validRefs = user.valid_referrals || 0;
      const remaining = 3 - validRefs;
      referralStatus = `\n👥 <b>Parrainages valides:</b> ${validRefs}/3 (${remaining} restant)`;
    }

    // CORRECTION ICI : Utiliser 'let' au lieu de 'const'
    let welcomeMessage = `<b>🏦 COVESTING TRADING BOT 🚀</b>\n\n`;
    welcomeMessage += `<i>Générez un revenu passif avec notre technologie de trading algorithmique avancée !</i>\n\n`;
    welcomeMessage += `💡 Conçu pour les investisseurs et traders souhaitant faire croître leur capital grâce à des stratégies de trading structurées, une exécution automatisée et un suivi de performance transparent — le tout depuis Telegram.\n\n`;
    welcomeMessage += `⚠️ <b>Avis de sécurité :</b>\n`;
    welcomeMessage += `COVESTING INVEST ne vous demandera jamais vos clés privées ou phrases de récupération.\n`;
    welcomeMessage += `Méfiez-vous des faux airdrops, publicités ou liens externes prétendant être nous.\n\n`;
    welcomeMessage += `<b>📊 VOTRE STATUT :</b>\n`;
    welcomeMessage += `• 📋 <b>Plans :</b> ${planNames}\n`;
    welcomeMessage += `• 💰 <b>Solde disponible :</b> ${totalSOL.toFixed(4)} SOL ($${totalUSDT.toFixed(2)})\n`;
    welcomeMessage += `• 📈 <b>Total déposé :</b> ${(parseFloat(user.deposited) || 0).toFixed(4)} SOL\n`;
    welcomeMessage += `• 👥 <b>Parrainages :</b> ${user.referrals || 0}\n`;
    welcomeMessage += `• 🎯 <b>Parrainages valides :</b> ${user.valid_referrals || 0}/3\n`;
    welcomeMessage += `${statusMessage}${freePlanExpired}${referralStatus}\n\n`;
    welcomeMessage += `<b>✨ FONCTIONNALITÉS :</b>\n`;
    welcomeMessage += `• 🤖 Trading Algorithmique 24/7\n`;
    welcomeMessage += `• 📈 Retours Garantis\n`;
    welcomeMessage += `• 🔒 Sécurité Maximale des Fonds\n`;
    welcomeMessage += `• 💼 Support Professionnel\n\n`;
    welcomeMessage += `<b>🎯 COMMENT COMMENCER :</b>\n`;
    welcomeMessage += `1. Choisissez un plan d'investissement\n`;
    welcomeMessage += `2. Activez votre plan\n`;
    welcomeMessage += `3. Commencez à trader depuis le menu Trading\n`;
    welcomeMessage += `4. Retirez vos profits\n\n`;
    welcomeMessage += `<i>👉 Sélectionnez une option ci-dessous pour commencer !</i>`;

    const options = {
      reply_markup: { inline_keyboard: buttons },
      parse_mode: 'HTML'
    };

    if (messageId) {
      try {
        await bot.editMessageText(welcomeMessage, {
          chat_id: chatId,
          message_id: messageId,
          ...options
        });
      } catch (error) {
        await bot.sendMessage(chatId, welcomeMessage, options);
      }
    } else {
      await bot.sendMessage(chatId, welcomeMessage, options);
    }
  } catch (error) {
    console.error('showMainMenu error:', error.message);
  }
}

// ==================== CALLBACK HANDLER ====================
bot.on('callback_query', async (callbackQuery) => {
  let msg = callbackQuery.message;
  const chatId = msg.chat.id;
  const messageId = msg.message_id;
  const data = callbackQuery.data;
  const callbackQueryId = callbackQuery.id;

  try {
    await safeAnswerCallbackQuery(callbackQueryId);
    
    switch(data) {
    
    case 'refresh_trading_timer':
  await showTradingMenu(chatId, messageId);
  break;
      case 'join_waitlist':
        await updateUser(chatId, { waitlist_access_granted: true });
        await bot.sendMessage(chatId, '✅ Accès direct accordé !');
        await showMainMenu(chatId, messageId);
        break;
        
      case 'enter_access_code':
        await showAccessCodeInput(chatId, messageId);
        break;
        
      case 'refresh_waitlist':
        await showWaitlistScreen(chatId);
        break;
        
      case 'continue_to_bot':
        await showMainMenu(chatId, messageId);
        break;
        
      case 'main_menu':
        await showMainMenu(chatId, messageId);
        break;
        
      case 'dashboard':
        await showDashboard(chatId, messageId);
        break;
        
      case 'plans_menu':
        await showPlansMenu(chatId, messageId);
        break;
        
      case 'wallet_menu':
        await showWalletMenu(chatId, messageId);
        break;
        
      case 'referral_menu':
        await showReferralMenu(chatId, messageId);
        break;
        
      case 'trading_menu':
        await showTradingMenu(chatId, messageId);
        break;
        
      case 'start_trading':
        await startTrading(chatId, messageId);
        break;
        
      case 'admin_panel':
        await showAdminPanel(chatId, messageId);
        break;
        
      case 'show_balance':
        await showBalance(chatId, messageId);
        break;
        
      case 'show_free_plan':
        await showPlanDetails(chatId, messageId, 'free');
        break;
        
      case 'show_discovery_plan':
        await showPlanDetails(chatId, messageId, 'discovery');
        break;
        
      case 'show_basic_plan':
        await showPlanDetails(chatId, messageId, 'basic');
        break;
        
      case 'show_starter_plan':
        await showPlanDetails(chatId, messageId, 'starter');
        break;
        
      case 'show_advanced_plan':
        await showPlanDetails(chatId, messageId, 'advanced');
        break;
        
      case 'show_pro_plan':
        await showPlanDetails(chatId, messageId, 'pro');
        break;
        
      case 'show_expert_plan':
        await showPlanDetails(chatId, messageId, 'expert');
        break;
        
      case 'show_vip_plan':
        await showPlanDetails(chatId, messageId, 'vip');
        break;
        
      case 'activate_free_plan':
        await activateFreePlan(chatId, messageId, callbackQueryId);
        break;
        
      case 'make_deposit':
        await bot.sendMessage(chatId, 
          `<b>💰 ACHAT DE PLAN</b>\n\n` +
          `Choisissez un plan dans le menu Plans.\n` +
          `Le paiement se fait directement via NowPayments.\n\n` +
          `<b>📈 Prix SOL actuel :</b> $${SOL_PRICE.toFixed(4)}`,
          { parse_mode: 'HTML' }
        );
        break;
        
      case 'make_withdrawal':
        setUserState(chatId, 'waiting_withdrawal_amount');
        await bot.sendMessage(chatId, 
          `<b>💰 DEMANDE DE RETRAIT</b>\n\n` +
          `💵 <b>Entrez le montant que vous souhaitez retirer :</b>\n\n` +
          `<i>Exemple : 0.1 (pour 0.1 SOL)</i>\n\n` +
          `⚠️ <b>Minimum :</b> Varie selon le plan\n` +
          `<b>📈 Prix SOL actuel :</b> $${SOL_PRICE.toFixed(4)}`,
          { parse_mode: 'HTML' }
        );
        break;
        
      case 'set_wallet':
        setUserState(chatId, 'waiting_wallet_address');
        await bot.sendMessage(chatId,
          `<b>⚙️ CONFIGURATION DU WALLET</b>\n\n` +
          `Pour configurer votre wallet Solana :\n\n` +
          `<b>📝 Entrez votre adresse Solana :</b>\n\n` +
          `<i>Exemple : So11111111111111111111111111111111111111112</i>\n\n` +
          `<b>🔍 Comment trouver mon adresse Solana ?</b>\n` +
          `1. Ouvrez votre wallet (Phantom, Solflare, Trust Wallet, etc.)\n` +
          `2. Cliquez sur "Receive" ou "Recevoir"\n` +
          `3. Copiez l'adresse qui commence par "So1..."`,
          { parse_mode: 'HTML' }
        );
        break;
        
      case 'show_my_wallet':
        await showMyWallet(chatId, messageId);
        break;
        
      case 'copy_referral_link':
        await copyReferralLink(chatId, messageId, callbackQueryId);
        break;
        
      case 'referral_stats':
        await showReferralStats(chatId, messageId);
        break;
        
      case 'referral_tips':
        await showReferralTips(chatId, messageId);
        break;
        
      case 'referral_ranking':
        await showReferralRanking(chatId, messageId);
        break;
        
      case 'help_support':
        await showHelpSupport(chatId, messageId);
        break;
        
      case 'my_investments':
        await showMyInvestments(chatId, messageId);
        break;
        
      case 'my_plans':
        await showMyPlans(chatId, messageId);
        break;
        
      case 'compare_plans':
        await comparePlans(chatId, messageId);
        break;
        
      case 'withdrawal_history':
        await showWithdrawalHistory(chatId, messageId);
        break;
        
      case 'calculate_fees':
        await showFeeCalculator(chatId, messageId);
        break;
        
      case 'update_sol_price_user':
        await updatePrices();
        await showFeeCalculator(chatId, messageId);
        break;
        
case (data.match(/^confirm_withdrawal_/) || {}).input:
    const amountSOL = parseFloat(data.replace('confirm_withdrawal_', ''));
    if (!isNaN(amountSOL)) {
        await processWithdrawalApproval(chatId, messageId, amountSOL, callbackQueryId);
    } else {
        await bot.answerCallbackQuery(callbackQueryId, {
            text: '❌ Montant invalide',
            show_alert: true
        });
    }
    break;
        
      case 'cancel_withdrawal':
        await updateUser(chatId, {
          withdrawal_pending: 0,
          withdrawal_status: 'none'
        });
        await showMainMenu(chatId, messageId);
        break;
        
      case 'activate_plan_discovery':
        await buyPlan(chatId, messageId, 'discovery');
        break;
        
      case 'activate_plan_basic':
        await buyPlan(chatId, messageId, 'basic');
        break;
        
      case 'activate_plan_starter':
        await buyPlan(chatId, messageId, 'starter');
        break;
        
      case 'activate_plan_advanced':
        await buyPlan(chatId, messageId, 'advanced');
        break;
        
      case 'activate_plan_pro':
        await buyPlan(chatId, messageId, 'pro');
        break;
        
      case 'activate_plan_expert':
        await buyPlan(chatId, messageId, 'expert');
        break;
        
      case 'activate_plan_vip':
        await buyPlan(chatId, messageId, 'vip');
        break;
        
      // Admin callbacks
      case 'admin_pending':
        await adminShowPending(chatId, messageId);
        break;
        
      case 'admin_users':
        await adminShowUsers(chatId, messageId);
        break;
        
      case 'admin_stats':
        await adminShowStats(chatId, messageId);
        break;
        
      case 'admin_broadcast':
        await bot.sendMessage(chatId, '📢 Utilisez la commande <code>/broadcast message</code> pour diffuser un message.', { parse_mode: 'HTML' });
        break;
        
      case 'admin_disable_withdrawals':
        WITHDRAWALS_ENABLED = false;
        await bot.sendMessage(chatId, '✅ Retraits désactivés');
        break;
        
      case 'admin_enable_withdrawals':
        WITHDRAWALS_ENABLED = true;
        await bot.sendMessage(chatId, '✅ Retraits activés');
        break;
        
      case 'admin_tools':
        await showAdminTools(chatId, messageId);
        break;
        
      case 'admin_export':
        await exportData(chatId);
        break;
        
      case 'admin_approve_withdrawal':
        const withdrawalId = data.split('_')[3];
        if (withdrawalId) {
          await processAdminWithdrawalAction(chatId, withdrawalId, 'approve');
        }
        break;
        
      case 'admin_reject_withdrawal':
        const rejectId = data.split('_')[3];
        if (rejectId) {
          await processAdminWithdrawalAction(chatId, rejectId, 'reject');
        }
        break;
        
      default:
        if (data.startsWith('buy_')) {
          const plan = data.replace('buy_', '');
          await buyPlan(chatId, messageId, plan);
        } else if (data.startsWith('admin_')) {
          await handleAdminCallback(data, chatId, messageId, callbackQueryId);
        } else if (data.startsWith('admin_listusers_')) {
          const page = parseInt(data.replace('admin_listusers_', ''));
          await bot.deleteMessage(chatId, msg.message_id);
          await bot.sendMessage(chatId, `/listusers ${page}`, { parse_mode: 'HTML' });
        }
        break;
    }
  } catch (error) {
    console.error('Callback error:', error.message);
  }
});

// ==================== FONCTIONS PRINCIPALES ====================

async function showDashboard(chatId, messageId) {
  try {
    const user = await getOrCreateUser(chatId);
    const totalSOL = getTotalBalance(user);
    const totalUSDT = convertSOLtoUSDT(totalSOL);
    const activePlans = await getUserActivePlans(chatId);
    const totalDaily = await getTotalDailyEarning(chatId);
    const totalDailyUSDT = convertSOLtoUSDT(totalDaily);

    const now = Math.floor(Date.now() / 1000);
    
    let canTrade = true;
    let nextClaimIn = 0;
    let hoursLeft = 0;
    
    if (user.last_claim && user.last_claim > 0) {
      nextClaimIn = Math.max(0, 86400 - (now - user.last_claim));
      canTrade = nextClaimIn === 0;
      hoursLeft = Math.ceil(nextClaimIn / 3600);
    }

    const withdrawalCheck = await canUserWithdraw(chatId);
    const canWithdraw = withdrawalCheck.canWithdraw;
    const withdrawalReason = withdrawalCheck.reason || '';

    let plansInfo = '';
    if (activePlans.length > 0) {
      plansInfo = '<b>🎯 PLANS ACTIFS :</b>\n';
      activePlans.forEach(plan => {
        const planConfig = PLANS[plan.plan_key];
        plansInfo += `• ${planConfig.name}: ${plan.daily_earning} SOL/jour\n`;
      });
      plansInfo += '\n';
    }

    let dashboardMessage = `<b>📊 TABLEAU DE BORD PERSONNEL</b>\n\n`;
    dashboardMessage += `<b>💰 PORTEFEUILLE :</b>\n`;
    dashboardMessage += `• 💵 <b>Compte Principal :</b> ${(parseFloat(user.main_balance) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.main_balance) || 0).toFixed(2)})\n`;
    dashboardMessage += `• 🤖 <b>Compte Trading :</b> ${(parseFloat(user.trading_balance) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.trading_balance) || 0).toFixed(2)})\n`;
    dashboardMessage += `• 👥 <b>Compte Parrainage :</b> ${(parseFloat(user.referral_balance) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.referral_balance) || 0).toFixed(2)})\n`;
    dashboardMessage += `• 🏦 <b>Total Disponible :</b> ${totalSOL.toFixed(4)} SOL ($${totalUSDT.toFixed(2)})\n\n`;
    
    dashboardMessage += plansInfo;
    
    dashboardMessage += `<b>🎯 INVESTISSEMENT ACTIF :</b>\n`;
    dashboardMessage += `• 📈 <b>Gain Quotidien Total :</b> ${totalDaily.toFixed(4)} SOL ($${totalDailyUSDT.toFixed(2)})\n`;
    dashboardMessage += `• ⏰ <b>Prochain Trading :</b> ${canTrade ? '✅ DISPONIBLE MAINTENANT' : `⏳ Dans ${hoursLeft} heures`}\n\n`;
    
    dashboardMessage += `<b>👥 RÉSEAU :</b>\n`;
    dashboardMessage += `• 🔗 <b>Parrainages Directs :</b> ${user.referrals || 0}\n`;
    dashboardMessage += `• ✅ <b>Parrainages Valides :</b> ${user.valid_referrals || 0}/3\n`;
    dashboardMessage += `• 💰 <b>Gains Réseau :</b> ${(parseFloat(user.referral_earnings_total) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.referral_earnings_total) || 0).toFixed(2)})\n`;
    dashboardMessage += `• 🏦 <b>Wallet :</b> ${user.wallet ? '✅ Configuré' : '❌ À configurer'}\n\n`;
    
    dashboardMessage += `<b>⚡ ACTIONS RAPIDES :</b>\n`;
    dashboardMessage += `${canTrade ? '✅ Allez dans le menu Trading pour lancer les robots !' : '⏳ Attendez le prochain trading...'}\n`;
    dashboardMessage += `${canWithdraw ? '✅ Retraits disponibles' : `❌ ${withdrawalReason}`}`;

    const buttons = [
      [{ text: '🤖 TRADING', callback_data: 'trading_menu' }],
      [
        { text: '📈 PLANS', callback_data: 'plans_menu' },
        { text: '🏦 RETRAIT', callback_data: 'make_withdrawal' }
      ],
      [
        { text: '👥 PARRAINAGE', callback_data: 'referral_menu' },
        { text: '💼 WALLET', callback_data: 'wallet_menu' }
      ],
      [{ text: '◀️ MENU', callback_data: 'main_menu' }]
    ];

    try {
      await bot.editMessageText(dashboardMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.sendMessage(chatId, dashboardMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('showDashboard error:', error.message);
  }
}

async function showPlansMenu(chatId, messageId) {
  try {
    const user = await getOrCreateUser(chatId);
    const activePlans = await getUserActivePlans(chatId);
    
    let currentPlans = 'Aucun';
    if (activePlans.length > 0) {
      currentPlans = activePlans.map(p => PLANS[p.plan_key].name).join(', ');
    }

    let plansMessage = `<b>🎯 PLANS D'INVESTISSEMENT - TRADING CRYPTO</b>\n\n`;
    plansMessage += `<i>Vos plans actifs : ${currentPlans}</i>\n\n`;
    plansMessage += `<b>📊 PLANS DISPONIBLES :</b>\n\n`;
    plansMessage += `<b>1️⃣ 🆓 ESSAI GRATUIT</b> - <i>Testez notre plateforme</i>\n`;
    plansMessage += `• Prix : 0 SOL (0 USD)\n`;
    plansMessage += `• Quotidien : 0.005 SOL ($${convertSOLtoUSDT(0.005).toFixed(2)})\n`;
    plansMessage += `• Durée : 14 jours seulement\n`;
    plansMessage += `• Gain total max : ~0.07 SOL ($${convertSOLtoUSDT(0.07).toFixed(2)})\n\n`;
    
    plansMessage += `<b>2️⃣ 🔍 DÉCOUVERTE 150%</b> - <i>Débutant</i>\n`;
    plansMessage += `• Prix : 0.1 SOL ($${convertSOLtoUSDT(0.1).toFixed(2)})\n`;
    plansMessage += `• Quotidien : 0.005 SOL ($${convertSOLtoUSDT(0.005).toFixed(2)})\n`;
    plansMessage += `• ROI : 150%\n`;
    plansMessage += `• Durée : 30 jours\n`;
    plansMessage += `• Paires : ${PLANS.discovery.pairs}\n\n`;
    
    plansMessage += `<b>3️⃣ 🥉 BASIQUE 150%</b> - <i>Intermédiaire</i>\n`;
    plansMessage += `• Prix : 0.5 SOL ($${convertSOLtoUSDT(0.5).toFixed(2)})\n`;
    plansMessage += `• Quotidien : 0.025 SOL ($${convertSOLtoUSDT(0.025).toFixed(2)})\n`;
    plansMessage += `• ROI : 150%\n`;
    plansMessage += `• Durée : 30 jours\n`;
    plansMessage += `• Paires : ${PLANS.basic.pairs}\n\n`;
    
    plansMessage += `<b>4️⃣ 🚀 STARTER 150%</b> - <i>Avancé</i>\n`;
    plansMessage += `• Prix : 1 SOL ($${convertSOLtoUSDT(1).toFixed(2)})\n`;
    plansMessage += `• Quotidien : 0.05 SOL ($${convertSOLtoUSDT(0.05).toFixed(2)})\n`;
    plansMessage += `• ROI : 150%\n`;
    plansMessage += `• Durée : 30 jours\n`;
    plansMessage += `• Paires : ${PLANS.starter.pairs}\n\n`;
    
    plansMessage += `<b>5️⃣ ⚡ AVANCÉ 150%</b> - <i>Expert</i>\n`;
    plansMessage += `• Prix : 1.5 SOL ($${convertSOLtoUSDT(1.5).toFixed(2)})\n`;
    plansMessage += `• Quotidien : 0.075 SOL ($${convertSOLtoUSDT(0.075).toFixed(2)})\n`;
    plansMessage += `• ROI : 150%\n`;
    plansMessage += `• Durée : 30 jours\n`;
    plansMessage += `• Paires : ${PLANS.advanced.pairs}\n\n`;
    
    plansMessage += `<b>6️⃣ 🥈 PRO 150%</b> - <i>Professionnel</i>\n`;
    plansMessage += `• Prix : 2 SOL ($${convertSOLtoUSDT(2).toFixed(2)})\n`;
    plansMessage += `• Quotidien : 0.10 SOL ($${convertSOLtoUSDT(0.10).toFixed(2)})\n`;
    plansMessage += `• ROI : 150%\n`;
    plansMessage += `• Durée : 30 jours\n`;
    plansMessage += `• Paires : ${PLANS.pro.pairs}\n\n`;
    
    plansMessage += `<b>7️⃣ 💎 EXPERT 150%</b> - <i>Élite</i>\n`;
    plansMessage += `• Prix : 4 SOL ($${convertSOLtoUSDT(4).toFixed(2)})\n`;
    plansMessage += `• Quotidien : 0.20 SOL ($${convertSOLtoUSDT(0.20).toFixed(2)})\n`;
    plansMessage += `• ROI : 150%\n`;
    plansMessage += `• Durée : 30 jours\n`;
    plansMessage += `• Paires : ${PLANS.expert.pairs}\n\n`;
    
    plansMessage += `<b>8️⃣ 🥇 VIP GLOBAL</b> - <i>VIP</i>\n`;
    plansMessage += `• Prix : 10 SOL ($${convertSOLtoUSDT(10).toFixed(2)})\n`;
    plansMessage += `• Quotidien : 0.50 SOL ($${convertSOLtoUSDT(0.50).toFixed(2)})\n`;
    plansMessage += `• Durée : 30 jours\n`;
    plansMessage += `• Paires : ${PLANS.vip.pairs}\n\n`;
    
    plansMessage += `<b>💡 Comment ça marche ?</b>\n`;
    plansMessage += `• Choisissez un plan et payez directement via NowPayments\n`;
    plansMessage += `• Le plan s'active automatiquement après paiement\n`;
    plansMessage += `• Commencez à trader depuis le menu Trading\n`;
    plansMessage += `• Nos robots génèrent des profits 24/7\n`;
    plansMessage += `• Retirez quand vous voulez !\n\n`;
    plansMessage += `<i>💎 Vous pouvez cumuler plusieurs plans pour augmenter vos gains !</i>`;

    const buttons = [
      [{ text: '🆓 ESSAI GRATUIT', callback_data: 'show_free_plan' }],
      [{ text: '🔍 DÉCOUVERTE 150%', callback_data: 'show_discovery_plan' }],
      [
        { text: '🥉 BASIQUE 150%', callback_data: 'show_basic_plan' },
        { text: '🚀 STARTER 150%', callback_data: 'show_starter_plan' }
      ],
      [
        { text: '⚡ AVANCÉ 150%', callback_data: 'show_advanced_plan' },
        { text: '🥈 PRO 150%', callback_data: 'show_pro_plan' }
      ],
      [
        { text: '💎 EXPERT 150%', callback_data: 'show_expert_plan' },
        { text: '🥇 VIP GLOBAL', callback_data: 'show_vip_plan' }
      ],
      [
        { text: '📊 COMPARER', callback_data: 'compare_plans' },
        { text: '💼 MES PLANS', callback_data: 'my_plans' }
      ],
      [{ text: '◀️ RETOUR', callback_data: 'main_menu' }]
    ];

    try {
      await bot.editMessageText(plansMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.sendMessage(chatId, plansMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('showPlansMenu error:', error.message);
  }
}

async function showMyPlans(chatId, messageId) {
  try {
    const activePlans = await getUserActivePlans(chatId);
    
    if (activePlans.length === 0) {
      let message = `<b>📭 AUCUN PLAN ACTIF</b>\n\n`;
      message += `Vous n'avez aucun plan d'investissement actif.\n\n`;
      message += `👉 <b>Choisissez un plan pour commencer à générer des revenus !</b>`;
      
      const buttons = [
        [{ text: '🎯 VOIR LES PLANS', callback_data: 'plans_menu' }],
        [{ text: '◀️ MENU PRINCIPAL', callback_data: 'main_menu' }]
      ];
      
      await bot.editMessageText(message, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
      return;
    }
    
    let message = `<b>💼 VOS PLANS ACTIFS</b>\n\n`;
    message += `<b>📊 ${activePlans.length} plan(s) actif(s)</b>\n\n`;
    
    let totalDaily = 0;
    let totalInvested = 0;
    let totalEarned = 0;
    
    activePlans.forEach((plan, index) => {
      const planConfig = PLANS[plan.plan_key];
      const daily = parseFloat(plan.daily_earning) || 0;
      const price = parseFloat(plan.price) || 0;
      const earned = parseFloat(plan.total_earned) || 0;
      
      totalDaily += daily;
      totalInvested += price;
      totalEarned += earned;
      
      const activatedDate = new Date(plan.activated_at);
      const daysActive = Math.floor((Date.now() - activatedDate) / (1000 * 60 * 60 * 24));
      
      message += `<b>${index + 1}. ${planConfig.name}</b>\n`;
      message += `   💰 Investi : ${price.toFixed(4)} SOL\n`;
      message += `   📈 Quotidien : ${daily.toFixed(4)} SOL\n`;
      message += `   🏦 Total gagné : ${earned.toFixed(4)} SOL\n`;
      message += `   📅 Actif depuis : ${daysActive} jour(s)\n`;
      message += `   🎯 ROI : ${planConfig.roi}\n\n`;
    });
    
    message += `<b>📈 TOTAUX :</b>\n`;
    message += `• 💰 Total investi : ${totalInvested.toFixed(4)} SOL ($${convertSOLtoUSDT(totalInvested).toFixed(2)})\n`;
    message += `• 📈 Gain quotidien total : ${totalDaily.toFixed(4)} SOL ($${convertSOLtoUSDT(totalDaily).toFixed(2)})\n`;
    message += `• 🏦 Total gagné depuis début : ${totalEarned.toFixed(4)} SOL ($${convertSOLtoUSDT(totalEarned).toFixed(2)})\n\n`;
    
    message += `<i>💡 Vous pouvez ajouter d'autres plans pour augmenter vos revenus !</i>`;

    const buttons = [
      [{ text: '🎯 AJOUTER UN PLAN', callback_data: 'plans_menu' }],
      [{ text: '🤖 COMMENCER À TRADER', callback_data: 'trading_menu' }],
      [{ text: '◀️ MENU PRINCIPAL', callback_data: 'main_menu' }]
    ];

    await bot.editMessageText(message, {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: { inline_keyboard: buttons },
      parse_mode: 'HTML'
    });
    
  } catch (error) {
    console.error('showMyPlans error:', error.message);
  }
}

async function showPlanDetails(chatId, messageId, planKey) {
  try {
    const user = await getOrCreateUser(chatId);
    const plan = PLANS[planKey];
    
    // Vérifier si l'utilisateur a déjà ce plan
    const existingPlan = await pool.query(
      'SELECT * FROM user_plans WHERE user_id = $1 AND plan_key = $2 AND is_active = TRUE',
      [chatId, planKey]
    );
    
    let actionButton = '';
    let statusInfo = '';
    let canActivate = false;
    
    if (planKey === 'free') {
      if (user.free_plan_activated) {
        if (user.free_plan_expiry && Date.now() > user.free_plan_expiry) {
          statusInfo = '❌ <b>STATUT :</b> Essai gratuit expiré';
          actionButton = '🔄 RENOUVELER LE PLAN';
          canActivate = true;
        } else {
          statusInfo = '✅ <b>STATUT :</b> Déjà activé';
          actionButton = '✅ Activé';
        }
      } else {
        statusInfo = '✅ <b>STATUT :</b> Disponible pour activation';
        actionButton = '🎁 ACTIVER ESSAI GRATUIT';
        canActivate = true;
      }
    } else {
      if (existingPlan.rows.length > 0) {
        statusInfo = '✅ <b>STATUT :</b> Plan actuellement actif';
        actionButton = '✅ ACTIF';
      } else {
        statusInfo = '✅ <b>STATUT :</b> Disponible pour achat';
        actionButton = `⚡ ACHETER ${plan.price} SOL`;
        canActivate = true;
      }
    }

    let planMessage = `<b>🎯 ${plan.name.toUpperCase()}</b>\n\n`;
    planMessage += `<b>💰 INVESTISSEMENT :</b> ${plan.price} SOL ($${convertSOLtoUSDT(plan.price).toFixed(2)})\n`;
    planMessage += `<b>📈 GAINS QUOTIDIENS :</b> ${plan.daily} SOL ($${convertSOLtoUSDT(plan.daily).toFixed(2)})\n`;
    planMessage += `<b>📊 ROI GARANTI :</b> ${plan.roi || 'Exceptionnel'}\n`;
    planMessage += `<b>⏰ DURÉE :</b> ${plan.duration}\n`;
    planMessage += `<b>💸 RETRAIT MINIMUM :</b> ${plan.min_withdrawal} SOL ($${convertSOLtoUSDT(plan.min_withdrawal).toFixed(2)})\n`;
    planMessage += `<b>🔄 RETRAITS MAX/JOUR :</b> ${plan.max_withdrawals_per_day || 1}\n`;
    planMessage += `<b>🤖 PAIRES DE TRADING :</b> ${plan.pairs} paires\n`;
    planMessage += `<b>⏱️ DURÉE DE SESSION :</b> ${Math.floor(plan.session_duration / 60)} minutes\n`;
    planMessage += `<b>📝 DESCRIPTION :</b> ${plan.description}\n\n`;
    
    planMessage += `${statusInfo}\n\n`;
    
    planMessage += `<b>✨ FONCTIONNALITÉS INCLUSES :</b>\n`;
    plan.features.forEach(f => {
      planMessage += `• ${f}\n`;
    });
    
    planMessage += `\n<b>📈 PROJECTION DE PROFITS :</b>\n`;
    planMessage += `• Par jour : ${plan.daily} SOL ($${convertSOLtoUSDT(plan.daily).toFixed(2)})\n`;
    planMessage += `• Par mois (30j) : ${(plan.daily * 30).toFixed(4)} SOL ($${convertSOLtoUSDT(plan.daily * 30).toFixed(2)})\n`;
    planMessage += `• Retour sur investissement : ${plan.roi || 'Exceptionnel'}\n\n`;
    
    planMessage += `<i>💎 Ce plan peut être cumulé avec vos autres plans actifs !</i>`;

    const buttons = [];
    
    if (planKey === 'free' && canActivate) {
      buttons.push([{ text: actionButton, callback_data: 'activate_free_plan' }]);
    } else if (planKey !== 'free') {
      if (canActivate) {
        buttons.push([{ text: actionButton, callback_data: `buy_${planKey}` }]);
      } else {
        buttons.push([{ text: actionButton, callback_data: 'plans_menu' }]);
      }
    }
    
    buttons.push(
      [{ text: '📋 TOUS LES PLANS', callback_data: 'plans_menu' }],
      [{ text: '💼 MON WALLET', callback_data: 'wallet_menu' }],
      [{ text: '◀️ MENU PRINCIPAL', callback_data: 'main_menu' }]
    );

    try {
      await bot.editMessageText(planMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.sendMessage(chatId, planMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('showPlanDetails error:', error.message);
  }
}

async function activateFreePlan(chatId, messageId, callbackQueryId) {
  try {
    const user = await getOrCreateUser(chatId);
    
    if (user.free_plan_activated && user.free_plan_expiry && Date.now() < user.free_plan_expiry) {
      await bot.sendMessage(chatId, '❌ Vous avez déjà activé le plan gratuit !');
      return;
    }
    
    const expiryDate = Date.now() + (14 * 24 * 60 * 60 * 1000);
    
    // Vérifier si le plan gratuit existe déjà
    const existingPlan = await pool.query(
      'SELECT * FROM user_plans WHERE user_id = $1 AND plan_key = $2',
      [chatId, 'free']
    );
    
    if (existingPlan.rows.length > 0) {
      // Mettre à jour le plan existant
      await pool.query(
        'UPDATE user_plans SET is_active = TRUE, expires_at = $1 WHERE user_id = $2 AND plan_key = $3',
        [new Date(expiryDate), chatId, 'free']
      );
    } else {
      // Créer un nouveau plan
      await pool.query(
        `INSERT INTO user_plans (user_id, plan_key, plan_name, price, daily_earning, expires_at) 
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [chatId, 'free', PLANS.free.name, 0, PLANS.free.daily, new Date(expiryDate)]
      );
    }
    
    await updateUser(chatId, { 
      free_plan_activated: true,
      free_plan_expiry: expiryDate,
      free_plan_requirements_met: false,
      last_claim: 0
    });
    
    await addTransaction(chatId, 'plan_activation', 0, 'Activation plan essai gratuit (14 jours)');
    
    let successMessage = `<b>✅ ESSAI GRATUIT ACTIVÉ AVEC SUCCÈS ! 🎉</b>\n\n`;
    successMessage += `<b>🎯 Votre plan d'essai est maintenant actif pour 14 jours !</b>\n\n`;
    successMessage += `<b>📊 DÉTAILS :</b>\n`;
    successMessage += `• Plan : Essai Gratuit\n`;
    successMessage += `• Gains quotidiens : 0.005 SOL ($${convertSOLtoUSDT(0.005).toFixed(2)})\n`;
    successMessage += `• Durée : 14 jours\n`;
    successMessage += `• Gain total max : ~0.07 SOL ($${convertSOLtoUSDT(0.07).toFixed(2)})\n`;
    successMessage += `• Expiration : ${new Date(expiryDate).toLocaleDateString()}\n\n`;
    
    successMessage += `<b>⚠️ CONDITIONS DE RETRAIT :</b>\n`;
    successMessage += `Pour retirer vos gains, vous avez besoin de :\n`;
    successMessage += `1. ✅ 3 parrainages valides (qui activent minimum le plan ${PLANS.free.min_referral_plan})\n`;
    successMessage += `   OU\n`;
    successMessage += `2. 💰 Passez à un plan payant\n\n`;
    
    successMessage += `<b>📊 VOTRE STATUT ACTUEL :</b>\n`;
    successMessage += `• Parrainages valides : 0/3\n`;
    successMessage += `• Jours restants : 14\n\n`;
    
    successMessage += `<b>⚡ VOUS POUVEZ MAINTENANT :</b>\n`;
    successMessage += `✅ <b>Commencer à trader immédiatement</b>\n`;
    successMessage += `✅ Parrainer des amis\n`;
    successMessage += `✅ Gagner des profits quotidiens\n\n`;
    
    successMessage += `<i>💡 Astuce : Commencez à trader maintenant pour générer vos premiers profits !</i>`;

    const buttons = [
      [{ text: '🚀 COMMENCER À TRADER', callback_data: 'trading_menu' }],
      [{ text: '👥 SYSTÈME DE PARRAINAGE', callback_data: 'referral_menu' }],
      [{ text: '💎 PASSER À UN PLAN', callback_data: 'plans_menu' }],
      [{ text: '🏠 MENU PRINCIPAL', callback_data: 'main_menu' }]
    ];
    
    try {
      await bot.editMessageText(successMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.sendMessage(chatId, successMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
    
  } catch (error) {
    console.error('activateFreePlan error:', error.message);
    await bot.sendMessage(chatId, '❌ Erreur lors de l\'activation. Veuillez réessayer.');
  }
}

async function buyPlan(chatId, messageId, planKey) {
  try {
    const user = await getOrCreateUser(chatId);
    const plan = PLANS[planKey];
    
    // Vérifier si l'utilisateur a déjà ce plan
    const existingPlan = await pool.query(
      'SELECT * FROM user_plans WHERE user_id = $1 AND plan_key = $2 AND is_active = TRUE',
      [chatId, planKey]
    );
    
    if (existingPlan.rows.length > 0) {
      await bot.sendMessage(chatId, '❌ Ce plan est déjà actif !');
      return;
    }
    
    const amountUSD = plan.price * SOL_PRICE;
    
    if (amountUSD < MIN_DEPOSIT_USD) {
      await bot.sendMessage(chatId, 
        `<b>❌ Montant trop faible !</b>\n\n` +
        `<b>💰 Nécessaire :</b> $${MIN_DEPOSIT_USD} USD\n` +
        `<b>💵 Plan :</b> $${amountUSD.toFixed(2)} USD\n\n` +
        `<i>💡 Choisissez un plan plus élevé.</i>`,
        { parse_mode: 'HTML' }
      );
      return;
    }
    
    // Créer l'invoice NowPayments
    let paymentData;
    try {
      paymentData = await createNowPaymentsInvoice(chatId, amountUSD, `Achat plan ${plan.name} - ${plan.price} SOL`);
      
      if (!paymentData || !paymentData.id) {
        throw new Error('Aucune donnée de paiement valide reçue');
      }
    } catch (error) {
      console.error('⚠️ Erreur système de paiement:', error.message);
      throw new Error(`Erreur système de paiement: ${error.message}`);
    }

    // Enregistrer le paiement
    await pool.query(
      `INSERT INTO payments (
        user_id, 
        plan, 
        amount, 
        amount_usdt, 
        payment_id, 
        invoice_id,
        payment_url,
        status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')`,
      [
        chatId, 
        planKey, 
        plan.price, 
        amountUSD, 
        paymentData.payment_id, 
        paymentData.invoice_id,
        paymentData.payment_url
      ]
    );

    // Message avec bouton de paiement
    let paymentMessage = `<b>💰 ACHAT DU PLAN ${plan.name.toUpperCase()}</b>\n\n` +
      `<b>💵 MONTANT :</b> $${amountUSD.toFixed(2)} USD (${plan.price.toFixed(4)} SOL)\n` +
      `<b>📈 PRIX SOL ACTUEL :</b> $${SOL_PRICE.toFixed(4)}\n` +
      `<b>🔗 LIEN DE PAIEMENT :</b>\n${paymentData.payment_url}\n\n` +
      `<b>📋 IDENTIFIANT :</b> <code>${paymentData.invoice_id}</code>\n\n` +
      `<b>📝 INSTRUCTIONS :</b>\n` +
      `1. Cliquez sur le lien de paiement\n` +
      `2. Payez $${amountUSD.toFixed(2)} USD en SOL\n` +
      `3. Attendez 1-2 confirmations\n` +
      `4. Votre plan sera activé automatiquement\n\n` +
      `<b>⚠️ IMPORTANT :</b>\n` +
      `• Sauvegardez l'identifiant\n` +
      `• Le système vérifie automatiquement\n` +
      `• Contactez le support en cas de problème`;

    const buttons = [
      [{ text: '💳 PAYER MAINTENANT', url: paymentData.payment_url }],
      [
        { text: '◀️ PLANS', callback_data: 'plans_menu' },
        { text: '🏠 MENU', callback_data: 'main_menu' }
      ]
    ];

    await bot.sendMessage(chatId, paymentMessage, {
      reply_markup: { inline_keyboard: buttons },
      parse_mode: 'HTML',
      disable_web_page_preview: false
    });
    
    // Message séparé avec l'ID pour référence
    await bot.sendMessage(chatId,
      `<b>📋 CONSERVEZ POUR RÉFÉRENCE</b>\n\n` +
      `Voici votre identifiant de transaction :\n\n` +
      `<b>📝 Invoice ID :</b> <code>${paymentData.invoice_id}</code>\n\n` +
      `<i>Utilisez cet ID pour vérifier le statut du paiement.</i>`,
      { parse_mode: 'HTML' }
    );
    
    // Log pour l'admin
    await notifyAdmin(
      `<b>🆕 NOUVEL ACHAT DE PLAN INITIÉ</b>\n\n` +
      `👤 Utilisateur : ${chatId}\n` +
      `🎯 Plan : ${plan.name}\n` +
      `💰 Montant : $${amountUSD} (${plan.price} SOL)\n` +
      `📋 Invoice ID : ${paymentData.invoice_id}\n` +
      `🔗 URL : ${paymentData.payment_url}\n` +
      `⏰ Date : ${new Date().toLocaleString()}`
    );
      
  } catch (error) {
    console.error('❌ buyPlan error:', error.message);
    
    let fallbackMessage = `<b>💰 ACHAT DU PLAN ${planKey.toUpperCase()}</b>\n\n` +
      `<b>💵 MONTANT :</b> $${(plan.price * SOL_PRICE).toFixed(2)} USD (${plan.price.toFixed(4)} SOL)\n` +
      `<b>📈 PRIX SOL ACTUEL :</b> $${SOL_PRICE.toFixed(4)}\n\n` +
      `<b>⚠️ SYSTÈME DE PAIEMENT TEMPORAIREMENT INDISPONIBLE</b>\n\n` +
      `<b>📝 INSTRUCTIONS DE PAIEMENT MANUEL :</b>\n` +
      `1. Envoyez <b>${plan.price.toFixed(4)} SOL</b> à :\n` +
      `<code>${DEPOSIT_WALLET}</code>\n\n` +
      `2. Contactez le support avec :\n` +
      `• Votre ID utilisateur : ${chatId}\n` +
      `• Plan : ${planKey}\n` +
      `• Montant : ${plan.price} SOL\n` +
      `• TXID de votre transaction\n\n` +
      `<b>📞 CONTACTER LE SUPPORT :</b>\n@${SUPPORT_USERNAME}`;

    const buttons = [
      [{ text: '📞 SUPPORT', url: `https://t.me/${SUPPORT_USERNAME}` }],
      [
        { text: '◀️ PLANS', callback_data: 'plans_menu' },
        { text: '🏠 MENU', callback_data: 'main_menu' }
      ]
    ];

    await bot.sendMessage(chatId, fallbackMessage, {
      reply_markup: { inline_keyboard: buttons },
      parse_mode: 'HTML'
    });
  }
}

async function showWalletMenu(chatId, messageId) {
  try {
    const user = await getOrCreateUser(chatId);
    const totalSOL = getTotalBalance(user);
    const totalUSDT = convertSOLtoUSDT(totalSOL);
    
    let walletMessage = `<b>💼 PORTEFEUILLE 💰</b>\n\n`;
    walletMessage += `<b>📊 SOLDE GLOBAL :</b> ${totalSOL.toFixed(4)} SOL ($${totalUSDT.toFixed(2)})\n\n`;
    
    walletMessage += `<b>💵 COMPTE PRINCIPAL :</b>\n`;
    walletMessage += `${(parseFloat(user.main_balance) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.main_balance) || 0).toFixed(2)})\n`;
    walletMessage += `<i>Pour les retraits</i>\n\n`;
    
    walletMessage += `<b>🤖 COMPTE TRADING :</b>\n`;
    walletMessage += `${(parseFloat(user.trading_balance) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.trading_balance) || 0).toFixed(2)})\n`;
    walletMessage += `<i>Gains totaux depuis le début : ${user.total_earnings_since_start || 0} SOL</i>\n\n`;
    
    walletMessage += `<b>👥 COMPTE PARRAINAGE :</b>\n`;
    walletMessage += `${(parseFloat(user.referral_balance) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.referral_balance) || 0).toFixed(2)})\n`;
    walletMessage += `<i>Gains de parrainage totaux : ${user.referral_earnings_total || 0} SOL</i>\n\n`;
    
    walletMessage += `<b>🎯 ACTIONS DISPONIBLES :</b>\n`;
    walletMessage += `• Retirer depuis le compte principal\n`;
    walletMessage += `• Configurer votre wallet Solana\n`;
    walletMessage += `• Vérifier les frais de retrait`;

    const buttons = [
      [
        { text: '📤 RETIRER', callback_data: 'make_withdrawal' },
        { text: '⚙️ WALLET', callback_data: 'set_wallet' }
      ],
      [
        { text: '📊 FRAIS', callback_data: 'calculate_fees' },
        { text: '📈 SOLDE', callback_data: 'show_balance' }
      ],
      [
        { text: '💼 MON WALLET', callback_data: 'show_my_wallet' },
        { text: '📋 HISTORIQUE', callback_data: 'withdrawal_history' }
      ],
      [{ text: '◀️ MENU PRINCIPAL', callback_data: 'main_menu' }]
    ];

    try {
      await bot.editMessageText(walletMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.sendMessage(chatId, walletMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('showWalletMenu error:', error.message);
  }
}

async function showMyWallet(chatId, messageId) {
  try {
    const user = await getOrCreateUser(chatId);
    
    if (!user.wallet) {
      let noWalletMessage = `<b>❌ WALLET NON CONFIGURÉ</b>\n\n` +
        `Vous n'avez pas encore configuré votre wallet Solana pour les retraits.\n\n` +
        `<b>📝 Pour configurer votre wallet :</b>\n` +
        `Cliquez sur le bouton "CONFIGURER WALLET" ci-dessous, puis envoyez votre adresse Solana.\n\n` +
        `<b>🔍 Comment trouver mon adresse Solana ?</b>\n` +
        `1. Ouvrez votre wallet (Phantom, Solflare, Trust Wallet, etc.)\n` +
        `2. Cliquez sur "Receive" ou "Recevoir"\n` +
        `3. Copiez l'adresse qui commence par "So1..."\n\n` +
        `<b>⚠️ Important :</b>\n` +
        `• Utilisez une adresse que vous contrôlez\n` +
        `• Les retraits sont irréversibles\n` +
        `• Vérifiez l'adresse avant de confirmer`;
      
      const buttons = {
        reply_markup: {
          inline_keyboard: [
            [{ text: '⚙️ CONFIGURER WALLET', callback_data: 'set_wallet' }],
            [{ text: '💼 RETOUR PORTEFEUILLE', callback_data: 'wallet_menu' }],
            [{ text: '🏠 MENU PRINCIPAL', callback_data: 'main_menu' }]
          ]
        }
      };
      
      if (messageId) {
        await bot.editMessageText(noWalletMessage, {
          chat_id: chatId,
          message_id: messageId,
          parse_mode: 'HTML',
          ...buttons
        });
      } else {
        await bot.sendMessage(chatId, noWalletMessage, { parse_mode: 'HTML', ...buttons });
      }
    } else {
      let walletMessage = `<b>✅ VOTRE WALLET SOLANA CONFIGURÉ</b>\n\n` +
        `<b>📍 Adresse :</b>\n<code>${user.wallet}</code>\n\n` +
        `<b>📊 Informations :</b>\n` +
        `• Tous vos retraits seront envoyés à cette adresse\n` +
        `• Les transactions Solana sont irréversibles\n` +
        `• Vérifiez toujours l'adresse avant de confirmer\n` +
        `• Dernière vérification : ${new Date().toLocaleDateString()}\n\n` +
        `<b>🔄 Pour modifier cette adresse :</b>\n` +
        `Cliquez sur "MODIFIER" ci-dessous\n\n` +
        `<b>🔒 Sécurité :</b>\n` +
        `Ne partagez jamais votre clé privée ou phrase de récupération !`;
      
      const buttons = {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '🏦 FAIRE UN RETRAIT', callback_data: 'make_withdrawal' },
              { text: '✏️ MODIFIER', callback_data: 'set_wallet' }
            ],
            [
              { text: '📊 FRAIS', callback_data: 'calculate_fees' },
              { text: '💼 PORTEFEUILLE', callback_data: 'wallet_menu' }
            ],
            [{ text: '🏠 MENU PRINCIPAL', callback_data: 'main_menu' }]
          ]
        }
      };
      
      if (messageId) {
        await bot.editMessageText(walletMessage, {
          chat_id: chatId,
          message_id: messageId,
          parse_mode: 'HTML',
          ...buttons
        });
      } else {
        await bot.sendMessage(chatId, walletMessage, { parse_mode: 'HTML', ...buttons });
      }
    }
  } catch (error) {
    console.error('showMyWallet error:', error.message);
    await bot.sendMessage(chatId, '❌ Erreur lors de l\'affichage du wallet.');
  }
}

async function showTradingMenu(chatId, messageId) {
  try {
    const user = await getOrCreateUser(chatId);
    const activePlans = await getUserActivePlans(chatId);
    
    if (activePlans.length === 0) {
      let errorMessage = `<b>❌ PAS DE PLAN ACTIF</b>\n\n`;
      errorMessage += `Vous devez activer un plan d'investissement avant d'utiliser le trading algorithmique.\n\n`;
      errorMessage += `<b>👉 Étapes à suivre :</b>\n`;
      errorMessage += `1. Allez dans "Plans d'investissement"\n`;
      errorMessage += `2. Activez le plan gratuit ou choisissez un plan\n`;
      errorMessage += `3. Retournez ici pour commencer à trader\n\n`;
      errorMessage += `<i>💡 Astuce : Commencez avec le plan gratuit pour tester la plateforme !</i>`;

      const buttons = [
        [{ text: '🎯 PLANS D\'INVESTISSEMENT', callback_data: 'plans_menu' }],
        [{ text: '◀️ MENU PRINCIPAL', callback_data: 'main_menu' }]
      ];

      try {
        await bot.editMessageText(errorMessage, {
          chat_id: chatId,
          message_id: messageId,
          reply_markup: { inline_keyboard: buttons },
          parse_mode: 'HTML'
        });
      } catch (error) {
        await bot.sendMessage(chatId, errorMessage, {
          reply_markup: { inline_keyboard: buttons },
          parse_mode: 'HTML'
        });
      }
      return;
    }

    const { totalDaily, totalPairs, totalSessionDuration } = await calculateTotalTradingParams(chatId);
    const now = Math.floor(Date.now() / 1000);
    
    let canTrade = true;
    let hoursLeft = 0;
    let minutesLeft = 0;
    let secondsLeft = 0;
    
    if (user.last_claim && user.last_claim > 0) {
      const nextClaimIn = Math.max(0, 86400 - (now - user.last_claim));
      canTrade = nextClaimIn === 0;
      hoursLeft = Math.floor(nextClaimIn / 3600);
      minutesLeft = Math.floor((nextClaimIn % 3600) / 60);
      secondsLeft = nextClaimIn % 60;
    }

    let tradingMessage = `<b>🤖 TRADING ALGORITHMIQUE ⚡</b>\n\n`;
    
    tradingMessage += `<b>📊 VOS PLANS :</b>\n`;
    activePlans.forEach(plan => {
      const planConfig = PLANS[plan.plan_key];
      tradingMessage += `• ${planConfig.name}: ${plan.daily_earning} SOL/jour\n`;
    });
    
    tradingMessage += `\n<b>💰 GAIN QUOTIDIEN TOTAL :</b> ${totalDaily.toFixed(4)} SOL ($${convertSOLtoUSDT(totalDaily).toFixed(2)})\n`;
    tradingMessage += `<b>🤖 PAIRES DE TRADING :</b> ${totalPairs} paires\n`;
    tradingMessage += `<b>⏱️ DURÉE DE SESSION :</b> ${Math.floor(totalSessionDuration / 60)} minutes\n`;
    tradingMessage += `<b>⏰ STATUT :</b> ${canTrade ? '✅ PRÊT À TRADER' : `⏳ PROCHAIN TRADING DANS ${hoursLeft}h ${minutesLeft}m ${secondsLeft}s`}\n\n`;
    
    tradingMessage += `<b>📈 PROCESSUS DE TRADING :</b>\n`;
    tradingMessage += `1. Lancement des robots IA\n`;
    tradingMessage += `2. Analyse du marché en temps réel\n`;
    tradingMessage += `3. Exécution automatique des trades\n`;
    tradingMessage += `4. Gains crédités sur votre compte principal\n\n`;
    
    tradingMessage += `<b>🔧 CONFIGURATION ACTUELLE :</b>\n`;
    tradingMessage += `• 🤖 Robots : IA Avancée\n`;
    tradingMessage += `• 📊 Paires : ${totalPairs} paires crypto\n`;
    tradingMessage += `• ⚡ Vitesse : Haute fréquence\n`;
    tradingMessage += `• 🛡️ Sécurité : Maximum\n`;
    tradingMessage += `• ⏱️ Durée : ${Math.floor(totalSessionDuration / 60)} minutes\n\n`;
    
    tradingMessage += `${canTrade ? '<b>✅ Cliquez sur "COMMENCER À TRADER" pour générer des profits !</b>' : '<b>⏳ Attendez le prochain cycle de trading...</b>'}`;

    const buttons = [];
    
    if (canTrade) {
      buttons.push([{ text: '🚀 COMMENCER À TRADER', callback_data: 'start_trading' }]);
    } else {
      // Bouton avec timer qui rafraîchit
      const timerText = `⏳ ${hoursLeft.toString().padStart(2, '0')}:${minutesLeft.toString().padStart(2, '0')}:${secondsLeft.toString().padStart(2, '0')}`;
      buttons.push([{ text: timerText, callback_data: 'refresh_trading_timer' }]);
    }
    
    buttons.push(
      [
        { text: '📊 TABLEAU DE BORD', callback_data: 'dashboard' },
        { text: '🎯 PLANS', callback_data: 'plans_menu' }
      ],
      [{ text: '◀️ MENU PRINCIPAL', callback_data: 'main_menu' }]
    );

    // Éditer ou envoyer le message
    if (messageId) {
      try {
        await bot.editMessageText(tradingMessage, {
          chat_id: chatId,
          message_id: messageId,
          reply_markup: { inline_keyboard: buttons },
          parse_mode: 'HTML'
        });
      } catch (error) {
        // Si l'édition échoue, envoyer un nouveau message
        await bot.sendMessage(chatId, tradingMessage, {
          reply_markup: { inline_keyboard: buttons },
          parse_mode: 'HTML'
        });
      }
    } else {
      await bot.sendMessage(chatId, tradingMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
    
  } catch (error) {
    console.error('showTradingMenu error:', error.message);
    try {
      await bot.sendMessage(chatId, '❌ Erreur lors du chargement du menu Trading.');
    } catch (sendError) {
      console.error('Erreur envoi message:', sendError.message);
    }
  }
}
async function startTrading(chatId, messageId) {
  try {
    const user = await getOrCreateUser(chatId);
    const activePlans = await getUserActivePlans(chatId);
    
    if (activePlans.length === 0) {
      await bot.sendMessage(chatId, '❌ Activez un plan d\'abord !');
      return;
    }

    const now = Math.floor(Date.now() / 1000);
    
    if (user.last_claim && user.last_claim > 0 && now - user.last_claim < 86400) {
      const hoursLeft = Math.ceil((86400 - (now - user.last_claim)) / 3600);
      await bot.sendMessage(chatId, `⏳ Prochain trading dans ${hoursLeft}h`);
      return;
    }

    const { totalDaily, totalPairs, totalSessionDuration } = await calculateTotalTradingParams(chatId);
    
    await bot.editMessageText(`<b>🤖 SIMULATION DE TRADING EN COURS ⚡</b>\n\n` +
      `🔄 Initialisation des algorithmes d'IA...\n` +
      `📊 Analyse du marché en temps réel...\n` +
      `<b>🤖 Robots actifs :</b> IA Avancée\n` +
      `<b>📊 Paires analysées :</b> ${totalPairs}\n` +
      `<b>⏱️ Durée estimée :</b> ${Math.floor(totalSessionDuration / 60)} minutes\n` +
      `<b>💰 Objectif quotidien :</b> ${totalDaily.toFixed(4)} SOL ($${convertSOLtoUSDT(totalDaily).toFixed(2)})`,
      {
        chat_id: chatId,
        message_id: messageId,
        parse_mode: 'HTML'
      }
    );

    const totalGain = await showTradingProgress(chatId, messageId, totalDaily, totalPairs, totalSessionDuration);

    // Transférer automatiquement les gains vers le compte principal
    const newMainBalance = (parseFloat(user.main_balance) || 0) + totalGain;
    const newTotalEarnings = (parseFloat(user.total_earnings_since_start) || 0) + totalGain;
    
    await updateUser(chatId, {
      main_balance: newMainBalance,
      total_earnings_since_start: newTotalEarnings,
      last_claim: now
    });
    
    // Mettre à jour les gains totaux de chaque plan
    for (const plan of activePlans) {
      const planDaily = parseFloat(plan.daily_earning) || 0;
      const planGain = (planDaily / totalDaily) * totalGain;
      
      await pool.query(
        'UPDATE user_plans SET total_earned = total_earned + $1 WHERE id = $2',
        [planGain, plan.id]
      );
    }
    
    await addTransaction(chatId, 'daily_earning', totalGain, `Trading réussi - ${activePlans.length} plan(s) actif(s)`);

    let successMessage = `<b>🎉 TRADING TERMINÉ AVEC SUCCÈS ! 💰</b>\n\n`;
    successMessage += `<b>📊 RÉSUMÉ DE LA SESSION :</b>\n`;
    successMessage += `• 🤖 Robots utilisés : IA Avancée\n`;
    successMessage += `• 📈 Paires tradées : ${totalPairs}\n`;
    successMessage += `• ⏱️ Durée : ${Math.floor(totalSessionDuration / 60)} minutes\n`;
    successMessage += `• 💰 <b>Profit total :</b> +${totalGain.toFixed(5)} SOL ($${convertSOLtoUSDT(totalGain).toFixed(2)})\n`;
    successMessage += `• 🎯 Plans actifs : ${activePlans.length}\n\n`;
    
    successMessage += `<b>💰 NOUVEAU SOLDE PRINCIPAL :</b> ${newMainBalance.toFixed(4)} SOL ($${convertSOLtoUSDT(newMainBalance).toFixed(2)})\n`;
    successMessage += `<b>📈 TOTAL GAINS DEPUIS DÉBUT :</b> ${newTotalEarnings.toFixed(4)} SOL ($${convertSOLtoUSDT(newTotalEarnings).toFixed(2)})\n`;
    successMessage += `<b>⏰ PROCHAIN TRADING :</b> Dans 24 heures\n\n`;
    
    successMessage += `<i>💡 Conseil : Vous pouvez maintenant retirer vos gains !</i>`;

    const buttons = [
      [
        { text: '📊 TABLEAU DE BORD', callback_data: 'dashboard' },
        { text: '🏦 RETRAIT', callback_data: 'make_withdrawal' }
      ],
      [
        { text: '🤖 TRADING', callback_data: 'trading_menu' },
        { text: '🏠 MENU PRINCIPAL', callback_data: 'main_menu' }
      ]
    ];

    await bot.editMessageText(successMessage, {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: { inline_keyboard: buttons },
      parse_mode: 'HTML'
    });

  } catch (error) {
    console.error('startTrading error:', error.message);
    
    try {
      const user = await getOrCreateUser(chatId);
      const { totalDaily } = await calculateTotalTradingParams(chatId);
      const newMainBalance = (parseFloat(user.main_balance) || 0) + totalDaily;
      const newTotalEarnings = (parseFloat(user.total_earnings_since_start) || 0) + totalDaily;
      const now = Math.floor(Date.now() / 1000);
      
      await updateUser(chatId, {
        main_balance: newMainBalance,
        total_earnings_since_start: newTotalEarnings,
        last_claim: now
      });
      
      await addTransaction(chatId, 'daily_earning', totalDaily, `Trading automatique complété`);
      
      await bot.sendMessage(chatId,
        `<b>✅ TRADING COMPLÉTÉ</b>\n\n` +
        `<b>💰 Profit :</b> +${totalDaily.toFixed(5)} SOL ($${convertSOLtoUSDT(totalDaily).toFixed(2)})\n` +
        `<b>🏦 Nouveau solde principal :</b> ${newMainBalance.toFixed(4)} SOL ($${convertSOLtoUSDT(newMainBalance).toFixed(2)})`,
        { parse_mode: 'HTML' }
      );
    } catch (fallbackError) {
      console.error('Fallback error:', fallbackError.message);
    }
  }
}

async function requestWithdrawalWithFees(chatId, amountSOL) {
  try {
    const user = await getOrCreateUser(chatId);
    const mainBalance = parseFloat(user.main_balance) || 0;
    
    if (!WITHDRAWALS_ENABLED) {
      await bot.sendMessage(chatId,
        `<b>⏸️ RETRAITS TEMPORAIREMENT DÉSACTIVÉS</b>\n\n` +
        `Les retraits sont actuellement désactivés pour maintenance.\n` +
        `Veuillez réessayer plus tard.`,
        { parse_mode: 'HTML' }
      );
      return;
    }
    
    const canWithdrawCheck = await canUserWithdraw(chatId);
    if (!canWithdrawCheck.canWithdraw) {
      await bot.sendMessage(chatId, canWithdrawCheck.reason);
      return;
    }
    
    // Vérifier le plan pour les limites de retrait
    const activePlans = await getUserActivePlans(chatId);
    let userPlan = 'free';
    if (activePlans.length > 0) {
      // Prendre le plan avec le plus haut minimum de retrait
      const paidPlans = activePlans.filter(p => p.plan_key !== 'free');
      if (paidPlans.length > 0) {
        userPlan = paidPlans[0].plan_key;
      }
    }
    
    const validation = validateWithdrawalAmount(amountSOL, userPlan);
    if (!validation.valid) {
      await bot.sendMessage(chatId, validation.reason, { parse_mode: 'HTML' });
      return;
    }
    
    const fees = validation.fees;
    
    if (amountSOL > mainBalance) {
      await bot.sendMessage(chatId, 
        `<b>❌ Solde principal insuffisant.</b>\n` +
        `<b>💵 Disponible :</b> ${mainBalance.toFixed(4)} SOL ($${convertSOLtoUSDT(mainBalance).toFixed(2)})\n` +
        `<b>💰 Demandé :</b> ${amountSOL.toFixed(4)} SOL`,
        { parse_mode: 'HTML' }
      );
      return;
    }
    
    if (!user.wallet) {
      await bot.sendMessage(chatId,
        `<b>❌ WALLET NON CONFIGURÉ</b>\n\n` +
        `Vous devez configurer votre wallet Solana avant de faire un retrait.\n\n` +
        `<i>Cliquez sur "CONFIGURER WALLET" ci-dessous.</i>`,
        { parse_mode: 'HTML' }
      );
      return;
    }
    
    if (user.withdrawal_status === 'pending') {
      await bot.sendMessage(chatId,
        `<b>⏳ RETRAIT EN ATTENTE</b>\n\n` +
        `Vous avez déjà un retrait en attente de ${parseFloat(user.withdrawal_pending).toFixed(4)} SOL.\n` +
        `Veuillez attendre qu'il soit traité.`,
        { parse_mode: 'HTML' }
      );
      return;
    }

    const netAmount = fees.netAmountSOL;
    
    if (netAmount <= 0) {
      await bot.sendMessage(chatId,
        `<b>❌ MONTANT TROP FAIBLE</b>\n\n` +
        `Avec ${amountSOL} SOL, après frais (${fees.feesSOL} SOL), ` +
        `vous recevriez ${netAmount.toFixed(4)} SOL.\n\n` +
        `<i>💡 Augmentez votre montant de retrait à au moins ${(MIN_WITHDRAW + 0.005).toFixed(4)} SOL.</i>`,
        { parse_mode: 'HTML' }
      );
      return;
    }

    let confirmationMessage = `<b>💸 DEMANDE DE RETRAIT - FRAIS DYNAMIQUES</b>\n\n` +
      `<b>📊 DÉTAILS DE LA DEMANDE :</b>\n` +
      `• 💰 <b>Montant brut :</b> ${amountSOL.toFixed(4)} SOL ($${convertSOLtoUSDT(amountSOL).toFixed(2)})\n` +
      `• 📈 <b>Prix SOL :</b> $${SOL_PRICE.toFixed(4)} (temps réel)\n` +
      `• ⚡ <b>Frais réseau :</b> ${fees.feesSOL} SOL ($${fees.feesUSD.toFixed(4)})\n` +
      `• 🏦 <b>Montant net :</b> ${netAmount.toFixed(4)} SOL ($${fees.netAmountUSD.toFixed(4)})\n` +
      `• 📍 <b>Destination :</b> <code>${user.wallet}</code>\n\n` +
      `<b>📋 RÈGLES DE FRAIS APPLIQUÉES :</b>\n` +
      `• ${fees.rulesApplied.feeStructure}\n` +
      `• Minimum net après frais : ${fees.rulesApplied.minNetAmount} SOL\n\n` +
      `<b>⚠️ IMPORTANT :</b>\n` +
      `• Les frais sont calculés avec le prix SOL réel\n` +
      `• Vous recevez le montant NET après frais\n\n` +
      `<b>✅ Voulez-vous procéder à ce retrait ?</b>`;

    const buttons = {
      reply_markup: {
        inline_keyboard: [
          [
            { text: `✅ APPROUVER (Recevoir ${netAmount.toFixed(4)} SOL)`, callback_data: `confirm_withdrawal_${amountSOL}` },
            { text: '❌ ANNULER', callback_data: 'cancel_withdrawal' }
          ],
          [
            { text: '📊 CALCULER LES FRAIS', callback_data: 'calculate_fees' },
            { text: '🏠 MENU PRINCIPAL', callback_data: 'main_menu' }
          ]
        ]
      }
    };

    await updateUser(chatId, {
      withdrawal_pending: amountSOL,
      withdrawal_status: 'pending_approval'
    });

    await bot.sendMessage(chatId, confirmationMessage, { parse_mode: 'HTML', ...buttons });

  } catch (error) {
    console.error('requestWithdrawalWithFees error:', error.message);
    await bot.sendMessage(chatId, '❌ Erreur lors du traitement de la demande de retrait');
  }
}

async function processWithdrawalApproval(chatId, messageId, amountSOL, callbackQueryId) {
  try {
    const user = await getOrCreateUser(chatId);
    
    if (Math.abs(parseFloat(user.withdrawal_pending) - amountSOL) > 0.001) {
      await bot.sendMessage(chatId, '❌ Incompatibilité de montant. Veuillez recommencer le retrait.');
      return;
    }
    
    const canWithdrawCheck = await canUserWithdraw(chatId);
    if (!canWithdrawCheck.canWithdraw) {
      await bot.sendMessage(chatId, canWithdrawCheck.reason);
      return;
    }
    
    const mainBalance = parseFloat(user.main_balance) || 0;
    if (amountSOL > mainBalance) {
      await bot.sendMessage(chatId, 
        `<b>❌ Solde principal insuffisant.</b>\n` +
        `<b>💵 Disponible :</b> ${mainBalance.toFixed(4)} SOL\n` +
        `<b>💰 Demandé :</b> ${amountSOL.toFixed(4)} SOL`,
        { parse_mode: 'HTML' }
      );
      return;
    }
    
    const fees = calculateDynamicFees(amountSOL);
    const netAmount = fees.netAmountSOL;
    
    const withdrawalId = await pool.query(
      `INSERT INTO withdrawals (
        user_id, 
        amount, 
        amount_usdt, 
        fees, 
        net_amount, 
        net_amount_usdt, 
        address, 
        status, 
        fees_paid_by_user
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', TRUE) RETURNING id`,
      [
        chatId, 
        amountSOL, 
        convertSOLtoUSDT(amountSOL), 
        fees.feesSOL, 
        netAmount, 
        convertSOLtoUSDT(netAmount), 
        user.wallet
      ]
    );

    const withdrawalIdValue = withdrawalId.rows[0].id;

    await updateUser(chatId, {
      withdrawal_status: 'pending',
      withdrawal_pending: amountSOL
    });

    await addTransaction(chatId, 'withdrawal_request', 0, 
      `Demande de retrait #${withdrawalIdValue} - ${amountSOL} SOL en attente`);

    const userConfirmation = `<b>✅ DEMANDE DE RETRAIT SOUMISE</b>\n\n` +
      `<b>📋 DEMANDE #${withdrawalIdValue}</b>\n` +
      `• 💰 <b>Montant brut :</b> ${amountSOL.toFixed(4)} SOL ($${convertSOLtoUSDT(amountSOL).toFixed(2)})\n` +
      `• 📈 <b>Prix SOL :</b> $${SOL_PRICE.toFixed(4)}\n` +
      `• ⚡ <b>Frais réseau :</b> ${fees.feesSOL} SOL ($${fees.feesUSD.toFixed(4)})\n` +
      `• 🏦 <b>Montant net :</b> ${netAmount.toFixed(4)} SOL ($${fees.netAmountUSD.toFixed(4)})\n` +
      `• 📍 <b>Destination :</b> <code>${user.wallet}</code>\n` +
      `• 💵 <b>Votre solde actuel :</b> ${mainBalance.toFixed(4)} SOL (non débité)\n\n` +
      `<b>⏰ TRAITEMENT :</b>\n` +
      `1. Notification admin envoyée\n` +
      `2. Approuvé automatiquement en 5 minutes\n` +
      `3. Fonds envoyés à votre wallet\n` +
      `4. Votre solde sera alors débité\n\n` +
      `<b>📞 Support :</b> @${SUPPORT_USERNAME}`;

    const userButtons = {
      reply_markup: {
        inline_keyboard: [
          [{ text: '📜 VOIR L\'HISTORIQUE', callback_data: 'withdrawal_history' }],
          [{ text: '💼 MON PORTEFEUILLE', callback_data: 'wallet_menu' }],
          [{ text: '🏠 MENU PRINCIPAL', callback_data: 'main_menu' }]
        ]
      }
    };

    if (messageId) {
      await bot.editMessageText(userConfirmation, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: userButtons.reply_markup,
        parse_mode: 'HTML'
      });
    } else {
      await bot.sendMessage(chatId, userConfirmation, { parse_mode: 'HTML', ...userButtons });
    }

    const adminNotification = `<b>⚠️ NOUVELLE DEMANDE DE RETRAIT</b>\n\n` +
      `<b>📋 DEMANDE #${withdrawalIdValue}</b>\n` +
      `👤 <b>Utilisateur :</b> ID ${chatId} (${user.username || 'Pas de nom'})\n` +
      `💰 <b>Montant brut :</b> ${amountSOL.toFixed(4)} SOL ($${convertSOLtoUSDT(amountSOL).toFixed(2)})\n` +
      `📈 <b>Prix SOL :</b> $${SOL_PRICE.toFixed(4)}\n` +
      `⚡ <b>Frais réseau :</b> ${fees.feesSOL} SOL\n` +
      `🏦 <b>Montant net :</b> ${netAmount.toFixed(4)} SOL ($${convertSOLtoUSDT(netAmount).toFixed(2)})\n` +
      `📍 <b>Destination :</b> <code>${user.wallet}</code>\n` +
      `💵 <b>Solde utilisateur :</b> ${mainBalance.toFixed(4)} SOL\n\n` +
      `<b>⏰ Sera traité automatiquement dans 5 minutes</b>\n\n` +
      `<b>🔧 Actions admin :</b>\n` +
      `<code>/approve ${withdrawalIdValue}</code> - Approuver manuellement\n` +
      `<code>/reject ${withdrawalIdValue}</code> - Rejeter\n` +
      `<code>/hold ${withdrawalIdValue}</code> - Mettre en attente`;

    await notifyAdmin(adminNotification);

    setTimeout(async () => {
      try {
        console.log(`⏰ Traitement automatique du retrait #${withdrawalIdValue}`);
        await processAutomaticWithdrawal(withdrawalIdValue);
      } catch (autoError) {
        console.error('❌ Erreur traitement automatique:', autoError.message);
      }
    }, 5 * 60 * 1000);

  } catch (error) {
    console.error('❌ processWithdrawalApproval error:', error.message, error.stack);
    
    await updateUser(chatId, {
      withdrawal_status: 'none',
      withdrawal_pending: 0
    });
    
    await bot.sendMessage(chatId, 
      `<b>❌ ERREUR LORS DE LA SOUMISSION</b>\n\n` +
      `Une erreur est survenue lors de la création de votre retrait.\n` +
      `Veuillez réessayer dans quelques instants.\n\n` +
      `<b>⚠️ Erreur :</b> ${error.message.substring(0, 100)}`,
      { parse_mode: 'HTML' }
    );
  }
}

async function processAutomaticWithdrawal(withdrawalId) {
  try {
    const withdrawal = await pool.query('SELECT * FROM withdrawals WHERE id = $1', [withdrawalId]);
    
    if (withdrawal.rows.length === 0 || withdrawal.rows[0].status !== 'pending') {
      return;
    }
    
    const withdrawalData = withdrawal.rows[0];
    
    if (!WITHDRAWALS_ENABLED) {
      await pool.query('UPDATE withdrawals SET status = $1, admin_notes = $2 WHERE id = $3', 
        ['on_hold', 'Retraits temporairement désactivés', withdrawalId]);
      
      await notifyAdmin(`⏸️ Retrait #${withdrawalId} en attente (retraits désactivés)`);
      
      await bot.sendMessage(withdrawalData.user_id,
        `<b>⏸️ RETRAIT EN ATTENTE</b>\n\n` +
        `Votre retrait de ${withdrawalData.amount} SOL est temporairement en attente.\n` +
        `Notre système est en maintenance.\n\n` +
        `<i>Nous traiterons votre retrait dès que possible.</i>`,
        { parse_mode: 'HTML' }
      );
      return;
    }
    
    let result;
    let sendError = null;
    
    try {
      if (connection && walletKeypair) {
        result = await sendSOLWithLowFees(withdrawalData.address, withdrawalData.net_amount);
      } else {
        throw new Error('Solana non configuré');
      }
    } catch (error) {
      sendError = error;
      result = { txid: `FAILED_${Date.now()}`, feesSOL: withdrawalData.fees };
    }
    
    if (sendError) {
      console.log(`❌ Retrait #${withdrawalId} échoué:`, sendError.message);
      
      await pool.query(`UPDATE withdrawals SET status = $1, admin_notes = $2, processed_at = CURRENT_TIMESTAMP WHERE id = $3`, 
        ['failed', `Échec : ${sendError.message.substring(0, 100)}`, withdrawalId]);
      
      const user = await getOrCreateUser(withdrawalData.user_id);
      const currentBalance = parseFloat(user.main_balance) || 0;
      
      await updateUser(withdrawalData.user_id, {
        withdrawal_status: 'none',
        withdrawal_pending: 0
      });
      
      await addTransaction(withdrawalData.user_id, 'withdrawal_failed', 0, 
        `Retrait #${withdrawalId} échoué - ${sendError.message.substring(0, 50)}`);
      
      await bot.sendMessage(withdrawalData.user_id,
        `<b>❌ RETRAIT ÉCHOUÉ</b>\n\n` +
        `Votre retrait de ${withdrawalData.amount} SOL n'a pas pu être traité.\n` +
        `<b>💰 Votre solde n'a pas été débité :</b> ${currentBalance.toFixed(4)} SOL\n` +
        `<b>⚠️ Raison :</b> ${sendError.message.substring(0, 100)}\n\n` +
        `<i>🔄 Vous pouvez réessayer le retrait.</i>`,
        { parse_mode: 'HTML' }
      );
      
      await notifyAdmin(
        `<b>❌ RETRAIT ÉCHOUÉ #${withdrawalId}</b>\n` +
        `👤 User: ${withdrawalData.user_id}\n` +
        `💰 ${withdrawalData.amount} SOL\n` +
        `❌ ${sendError.message}\n` +
        `💵 Solde restant: ${currentBalance.toFixed(4)} SOL`
      );
      
    } else {
      console.log(`✅ Retrait #${withdrawalId} réussi:`, result.txid);
      
      const actualFeesSOL = result.feesSOL || withdrawalData.fees;
      
      await pool.query(`UPDATE withdrawals SET status = $1, processed_at = CURRENT_TIMESTAMP, txid = $2, fees = $3 WHERE id = $4`, 
        ['approved', result.txid, actualFeesSOL, withdrawalId]);
      
      const user = await getOrCreateUser(withdrawalData.user_id);
      const currentBalance = parseFloat(user.main_balance) || 0;
      
      let newBalance = currentBalance - parseFloat(withdrawalData.amount);
      
      if (newBalance < 0) {
        console.error(`❌ Solde négatif pour user ${withdrawalData.user_id} après retrait`);
        newBalance = 0;
      }
      
      const today = new Date().toISOString().split('T')[0];
      let withdrawalCountToday = user.withdrawal_count_today || 0;
      let lastDailyWithdrawal = user.last_daily_withdrawal;
      
      if (lastDailyWithdrawal !== today) {
        withdrawalCountToday = 1;
        lastDailyWithdrawal = today;
      } else {
        withdrawalCountToday += 1;
      }
      
      await updateUser(withdrawalData.user_id, {
        main_balance: newBalance,
        last_withdraw: Math.floor(Date.now() / 1000),
        last_daily_withdrawal: lastDailyWithdrawal,
        withdrawal_count_today: withdrawalCountToday,
        withdrawal_status: 'none',
        withdrawal_pending: 0,
        total_withdrawn: (parseFloat(user.total_withdrawn) || 0) + parseFloat(withdrawalData.amount),
        total_withdrawn_usdt: (parseFloat(user.total_withdrawn_usdt) || 0) + convertSOLtoUSDT(parseFloat(withdrawalData.amount))
      });
      
      await addTransaction(withdrawalData.user_id, 'withdrawal', -parseFloat(withdrawalData.amount), 
        `Retrait #${withdrawalId} approuvé - TX: ${result.txid}`);
      
      await bot.sendMessage(withdrawalData.user_id, 
        `<b>✅ RETRAIT COMPLÉTÉ !</b>\n\n` +
        `<b>📋 Transaction #${withdrawalId}</b>\n` +
        `• 💰 <b>Montant :</b> ${parseFloat(withdrawalData.amount).toFixed(4)} SOL\n` +
        `• ⚡ <b>Frais :</b> ${actualFeesSOL.toFixed(6)} SOL\n` +
        `• 🏦 <b>Net reçu :</b> ${parseFloat(withdrawalData.net_amount).toFixed(4)} SOL\n` +
        `• 📤 <b>Wallet :</b> <code>${withdrawalData.address.substring(0, 20)}...</code>\n` +
        `• 🔗 <b>TXID :</b> <code>${result.txid}</code>\n` +
        `• 📊 <b>Nouveau solde :</b> ${newBalance.toFixed(4)} SOL`,
        { parse_mode: 'HTML' }
      );
      
      await notifyAdmin(
        `<b>✅ RETRAIT TRAITÉ #${withdrawalId}</b>\n` +
        `👤 User: ${withdrawalData.user_id}\n` +
        `💰 ${withdrawalData.amount} SOL\n` +
        `🔗 ${result.txid}`
      );
    }
      
  } catch (error) {
    console.error('❌ processAutomaticWithdrawal error:', error.message);
    
    try {
      await pool.query('UPDATE withdrawals SET status = $1, admin_notes = $2 WHERE id = $3', 
        ['failed', `Erreur système: ${error.message.substring(0, 50)}`, withdrawalId]);
      
      const withdrawal = await pool.query('SELECT user_id FROM withdrawals WHERE id = $1', [withdrawalId]);
      if (withdrawal.rows.length > 0) {
        await updateUser(withdrawal.rows[0].user_id, {
          withdrawal_status: 'none',
          withdrawal_pending: 0
        });
      }
    } catch (err) {
      console.error('Erreur de nettoyage:', err.message);
    }
  }
}

async function showReferralMenu(chatId, messageId) {
  try {
    const user = await getOrCreateUser(chatId);
    const botInfo = await bot.getMe();
    const botUsername = botInfo.username;
    const link = `https://t.me/${botUsername}?start=${user.referral_code}`;
    
    let referralMessage = `<b>👥 PROGRAMME DE PARRAINAGE 💰</b>\n\n`;
    referralMessage += `<b>📊 VOS STATISTIQUES :</b>\n`;
    referralMessage += `• 💰 <b>Gains parrainage :</b> ${(parseFloat(user.referral_earnings_total) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.referral_earnings_total) || 0).toFixed(2)})\n`;
    referralMessage += `• 👥 <b>Parrainages directs :</b> ${user.referrals || 0}\n`;
    referralMessage += `• ✅ <b>Parrainages valides :</b> ${user.valid_referrals || 0}/3\n`;
    referralMessage += `• 🔑 <b>Votre code de parrainage :</b> <code>${user.referral_code || 'Génération...'}</code>\n`;
    
    // Déterminer le niveau
    let level = '🥉 Bronze';
    let levelIcon = '🥉';
    if (user.referrals >= 10) {
      level = '💎 Diamant';
      levelIcon = '💎';
    } else if (user.referrals >= 5) {
      level = '🥇 Or';
      levelIcon = '🥇';
    } else if (user.referrals >= 3) {
      level = '🥈 Argent';
      levelIcon = '🥈';
    }
    
    referralMessage += `• 🏆 <b>Niveau :</b> ${level}\n\n`;
    
    referralMessage += `<b>🔗 LIEN DE PARRAINAGE :</b>\n`;
    referralMessage += `<code>${link}</code>\n\n`;
    
    referralMessage += `<b>💰 COMMISSIONS :</b>\n`;
    referralMessage += `• <b>Niveau 1 (Direct) :</b> 10% des achats de plans\n\n`;
    
    referralMessage += `<b>🎯 CONDITIONS DE PARRAINAGE VALIDE :</b>\n`;
    referralMessage += `• Le filleul doit acheter au moins le plan ${PLANS.free.min_referral_plan}\n`;
    referralMessage += `• Seuls les plans payants comptent pour les 3 parrainages requis\n`;
    referralMessage += `• Les parrainages essai gratuit ne comptent PAS\n\n`;
    
    referralMessage += `<b>✨ AVANTAGES :</b>\n`;
    referralMessage += `• 🎁 Revenu passif supplémentaire\n`;
    referralMessage += `• 🏆 Niveaux avec récompenses\n`;
    referralMessage += `• 📊 Tableau de bord détaillé\n`;
    referralMessage += `• ✅ Compte pour les conditions de retrait du plan gratuit\n\n`;
    
    referralMessage += `<b>🏆 REJOIGNEZ NOTRE COMMUNAUTÉ :</b>\n`;
    referralMessage += `${COMMUNITY_LINK}`;

    const buttons = [
      [
        { text: '📋 COPIER LE LIEN', callback_data: 'copy_referral_link' },
        { text: '📊 STATISTIQUES', callback_data: 'referral_stats' }
      ],
      [
        { text: '💡 ASTUCES', callback_data: 'referral_tips' },
        { text: '🏆 CLASSEMENT', callback_data: 'referral_ranking' }
      ],
      [{ text: '👥 REJOINDRE', url: COMMUNITY_LINK }],
      [{ text: '◀️ MENU PRINCIPAL', callback_data: 'main_menu' }]
    ];

    try {
      await bot.editMessageText(referralMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.editMessageText(referralMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('showReferralMenu error:', error.message);
    
    try {
      await bot.sendMessage(chatId, 
        'Une erreur est survenue lors du chargement du menu parrainage. Veuillez réessayer.'
      );
    } catch (sendError) {
      console.error('Erreur envoi message:', sendError.message);
    }
  }
}

async function copyReferralLink(chatId, messageId, callbackQueryId) {
  try {
    const user = await getOrCreateUser(chatId);
    const botInfo = await bot.getMe();
    const botUsername = botInfo.username;
    const link = `https://t.me/${botUsername}?start=${user.referral_code}`;
    
    await bot.sendMessage(chatId, 
      `<b>🔗 VOTRE LIEN DE PARRAINAGE :</b>\n\n` +
      `<code>${link}</code>\n\n` +
      `<b>📋 Votre code de parrainage :</b> <code>${user.referral_code}</code>\n\n` +
      `<b>📤 Partagez avec des amis pour gagner des bonus !</b>\n` +
      `<b>✅ Les parrainages valides aident à débloquer les retraits du plan gratuit</b>`,
      { parse_mode: 'HTML' }
    );
    
    await safeAnswerCallbackQuery(callbackQueryId, {
      text: '✅ Lien envoyé dans le chat.',
      show_alert: false
    });
  } catch (error) {
    console.error('copyReferralLink error:', error.message);
  }
}

async function showReferralStats(chatId, messageId) {
  try {
    const user = await getOrCreateUser(chatId);
    const botInfo = await bot.getMe();
    const botUsername = botInfo.username;
    const link = `https://t.me/${botUsername}?start=${user.referral_code}`;
    
    const validReferrals = await pool.query(
      'SELECT * FROM valid_referrals WHERE referrer_id = $1 ORDER BY activated_at DESC LIMIT 10', 
      [chatId]
    );
    
    let referralMessage = `<b>📊 STATISTIQUES DE PARRAINAGE</b>\n\n`;
    referralMessage += `<b>💰 GAINS TOTAUX :</b> ${(parseFloat(user.referral_earnings_total) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.referral_earnings_total) || 0).toFixed(2)})\n`;
    referralMessage += `<b>👥 PARRAINAGES DIRECTS :</b> ${user.referrals || 0}\n`;
    referralMessage += `<b>✅ PARRAINAGES VALIDES :</b> ${user.valid_referrals || 0}/3\n\n`;
    
    referralMessage += `<b>🔗 LIEN DE PARRAINAGE :</b>\n`;
    referralMessage += `<code>${link}</code>\n\n`;
    
    referralMessage += `<b>🔑 VOTRE CODE :</b> <code>${user.referral_code}</code>\n\n`;
    
    // Déterminer le niveau
    let level = '🥉 Bronze';
    let nextLevel = '🥈 Argent (3 parrainages)';
    let needed = 3 - (user.referrals || 0);
    if (user.referrals >= 3) {
      level = '🥈 Argent';
      nextLevel = '🥇 Or (5 parrainages)';
      needed = 5 - (user.referrals || 0);
    }
    if (user.referrals >= 5) {
      level = '🥇 Or';
      nextLevel = '💎 Diamant (10 parrainages)';
      needed = 10 - (user.referrals || 0);
    }
    if (user.referrals >= 10) {
      level = '💎 Diamant';
      nextLevel = '🎖️ Niveau maximum atteint';
      needed = 0;
    }
    
    referralMessage += `<b>🏆 VOTRE NIVEAU :</b> ${level}\n`;
    referralMessage += `<b>🎯 PROCHAIN NIVEAU :</b> ${nextLevel}\n`;
    if (needed > 0) {
      referralMessage += `<b>📈 RESTANT :</b> ${needed} parrainage(s)\n\n`;
    } else {
      referralMessage += `\n`;
    }
    
    referralMessage += `<b>📋 PARRAINAGES VALIDES RÉCENTS :</b>\n`;
    
    if (validReferrals.rows.length > 0) {
      validReferrals.rows.forEach((ref, index) => {
        referralMessage += `${index + 1}. Plan : ${ref.referral_plan} - ${new Date(ref.activated_at).toLocaleDateString()}\n`;
      });
    } else {
      referralMessage += 'Aucun parrainage valide pour le moment. Partagez votre lien !';
    }

    const buttons = [
      [
        { text: '📋 COPIER LE LIEN', callback_data: 'copy_referral_link' },
        { text: '💡 ASTUCES', callback_data: 'referral_tips' }
      ],
      [
        { text: '🏆 CLASSEMENT', callback_data: 'referral_ranking' },
        { text: '◀️ RETOUR', callback_data: 'referral_menu' }
      ]
    ];

    try {
      await bot.editMessageText(referralMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.sendMessage(chatId, referralMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('showReferralStats error:', error.message);
  }
}

async function showReferralTips(chatId, messageId) {
  try {
    let tipsMessage = `<b>💡 ASTUCES DE PARRAINAGE 🚀</b>\n\n`;
    
    tipsMessage += `<b>🎯 STRATÉGIES EFFICACES :</b>\n\n`;
    
    tipsMessage += `<b>1️⃣ RÉSEAUX SOCIAUX :</b>\n`;
    tipsMessage += `• Créez un groupe Telegram dédié\n`;
    tipsMessage += `• Partagez vos vrais résultats\n`;
    tipsMessage += `• Postez des captures d'écran de vos gains\n\n`;
    
    tipsMessage += `<b>2️⃣ CONTENU QUALITÉ :</b>\n`;
    tipsMessage += `• Faites des tutoriels vidéo\n`;
    tipsMessage += `• Écrivez des articles\n`;
    tipsMessage += `• Créez des infographies\n\n`;
    
    tipsMessage += `<b>3️⃣ COMMUNAUTÉS :</b>\n`;
    tipsMessage += `• Rejoignez des groupes crypto\n`;
    tipsMessage += `• Participez aux discussions\n`;
    tipsMessage += `• Soyez utile et répondez aux questions\n\n`;
    
    tipsMessage += `<b>✅ À ÉVITER :</b>\n`;
    tipsMessage += `• Spam\n`;
    tipsMessage += `• Promesses irréalistes\n`;
    tipsMessage += `• Pression excessive\n\n`;
    
    tipsMessage += `<b>🎁 ASTUCES BONUS :</b>\n`;
    tipsMessage += `• Concentrez-vous sur les parrainages VALIDES (plans payants)\n`;
    tipsMessage += `• Expliquez clairement les avantages\n`;
    tipsMessage += `• Offrez de l'aide aux nouveaux membres\n\n`;
    
    tipsMessage += `<b>👥 REJOIGNEZ NOTRE COMMUNAUTÉ :</b>\n`;
    tipsMessage += `${COMMUNITY_LINK}`;

    const buttons = [
      [
        { text: '📊 STATISTIQUES', callback_data: 'referral_stats' },
        { text: '🏆 CLASSEMENT', callback_data: 'referral_ranking' }
      ],
      [{ text: '👥 REJOINDRE', url: COMMUNITY_LINK }],
      [{ text: '◀️ RETOUR', callback_data: 'referral_menu' }]
    ];

    try {
      await bot.editMessageText(tipsMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.sendMessage(chatId, tipsMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('showReferralTips error:', error.message);
  }
}

async function showReferralRanking(chatId, messageId) {
  try {
    const topReferrers = await pool.query(`
      SELECT username, referrals, valid_referrals, referral_earnings_total 
      FROM users 
      WHERE referrals > 0 
      ORDER BY referrals DESC 
      LIMIT 10
    `);

    let rankingMessage = `<b>🏆 CLASSEMENT DES TOP PARRAINEURS 🥇</b>\n\n`;
    rankingMessage += `<b>📊 TOP 10 :</b>\n\n`;

    if (topReferrers.rows.length === 0) {
      rankingMessage += `Aucun parraineur actif pour le moment. Soyez le premier !`;
    } else {
      topReferrers.rows.forEach((user, index) => {
        const medal = index === 0 ? '🥇' : index === 1 ? '🥈' : index === 2 ? '🥉' : `${index + 1}.`;
        rankingMessage += `${medal} <b>${user.username || 'Anonyme'}</b>\n`;
        rankingMessage += `   👥 Parrainages : ${user.referrals || 0}\n`;
        rankingMessage += `   ✅ Valides : ${user.valid_referrals || 0}\n`;
        rankingMessage += `   💰 Gains : ${(parseFloat(user.referral_earnings_total) || 0).toFixed(4)} SOL\n\n`;
      });
    }

    const user = await getOrCreateUser(chatId);
    const userRankResult = await pool.query(`
      SELECT COUNT(*) as rank FROM users 
      WHERE referrals > (SELECT referrals FROM users WHERE user_id = $1)
    `, [chatId]);
    
    const userRank = parseInt(userRankResult.rows[0].rank) + 1;
    
    rankingMessage += `<b>📈 VOTRE POSITION :</b> #${userRank}\n`;
    rankingMessage += `• 👥 Vos parrainages : ${user.referrals || 0}\n`;
    rankingMessage += `• ✅ Vos parrainages valides : ${user.valid_referrals || 0}\n`;
    rankingMessage += `• 💰 Vos gains : ${(parseFloat(user.referral_earnings_total) || 0).toFixed(4)} SOL\n`;

    rankingMessage += `\n<b>💡 NIVEAU SUIVANT :</b>\n`;
    if (user.referrals < 3) {
      rankingMessage += `Besoin de ${3 - (user.referrals || 0)} parrainages pour Argent`;
    } else if (user.referrals < 5) {
      rankingMessage += `Besoin de ${5 - (user.referrals || 0)} parrainages pour Or`;
    } else if (user.referrals < 10) {
      rankingMessage += `Besoin de ${10 - (user.referrals || 0)} parrainages pour Diamant`;
    } else {
      rankingMessage += `Félicitations ! Vous avez atteint le niveau maximum !`;
    }

    const buttons = [
      [
        { text: '📊 STATISTIQUES', callback_data: 'referral_stats' },
        { text: '💡 ASTUCES', callback_data: 'referral_tips' }
      ],
      [{ text: '◀️ RETOUR', callback_data: 'referral_menu' }]
    ];

    try {
      await bot.editMessageText(rankingMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.sendMessage(chatId, rankingMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('showReferralRanking error:', error.message);
  }
}

async function showBalance(chatId, messageId) {
  try {
    const user = await getOrCreateUser(chatId);
    const totalSOL = getTotalBalance(user);
    const totalUSDT = convertSOLtoUSDT(totalSOL);
    
    let balanceMessage = `<b>💰 VOTRE SOLDE DÉTAILLÉ</b>\n\n`;
    
    balanceMessage += `<b>💵 COMPTE PRINCIPAL :</b> ${(parseFloat(user.main_balance) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.main_balance) || 0).toFixed(2)})\n`;
    balanceMessage += `<b>🤖 COMPTE TRADING :</b> ${(parseFloat(user.trading_balance) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.trading_balance) || 0).toFixed(2)})\n`;
    balanceMessage += `<i>Gains totaux depuis début : ${user.total_earnings_since_start || 0} SOL</i>\n\n`;
    
    balanceMessage += `<b>👥 COMPTE PARRAINAGE :</b> ${(parseFloat(user.referral_balance) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.referral_balance) || 0).toFixed(2)})\n`;
    balanceMessage += `<i>Gains parrainage totaux : ${user.referral_earnings_total || 0} SOL</i>\n\n`;
    
    balanceMessage += `<b>🏦 TOTAL DISPONIBLE :</b> ${totalSOL.toFixed(4)} SOL ($${totalUSDT.toFixed(2)})\n\n`;
    
    const activePlans = await getUserActivePlans(chatId);
    if (activePlans.length > 0) {
      balanceMessage += `<b>📊 PLANS ACTIFS :</b>\n`;
      activePlans.forEach(plan => {
        const planConfig = PLANS[plan.plan_key];
        balanceMessage += `• ${planConfig.name}: ${plan.daily_earning} SOL/jour\n`;
      });
      balanceMessage += `\n`;
    }
    
    balanceMessage += `<b>📈 DÉTAILS :</b>\n`;
    balanceMessage += `• Parrainages : ${user.referrals || 0}\n`;
    balanceMessage += `• Parrainages valides : ${user.valid_referrals || 0}/3\n`;
    balanceMessage += `• Wallet : ${user.wallet ? '✅ Configuré' : '❌ Non configuré'}\n`;
    balanceMessage += `• Prix SOL : $${SOL_PRICE.toFixed(4)}\n`;
    balanceMessage += `• Total déposé : ${(parseFloat(user.deposited) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.deposited) || 0).toFixed(2)})\n`;
    balanceMessage += `• Total retiré : ${(parseFloat(user.total_withdrawn) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.total_withdrawn) || 0).toFixed(2)})`;

    const buttons = [
      [
        { text: '🏦 RETRAIT', callback_data: 'make_withdrawal' },
        { text: '🎯 PLANS', callback_data: 'plans_menu' }
      ],
      [
        { text: '💼 WALLET', callback_data: 'wallet_menu' },
        { text: '📊 TABLEAU DE BORD', callback_data: 'dashboard' }
      ],
      [{ text: '◀️ MENU PRINCIPAL', callback_data: 'main_menu' }]
    ];

    try {
      await bot.editMessageText(balanceMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.sendMessage(chatId, balanceMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('showBalance error:', error.message);
  }
}

async function showMyInvestments(chatId, messageId) {
  try {
    const user = await getOrCreateUser(chatId);
    const transactions = await pool.query(
      'SELECT * FROM transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10', 
      [chatId]
    );

    let investmentsMessage = '';
    if (transactions.rows.length === 0) {
      investmentsMessage = '<b>📭 AUCUNE TRANSACTION</b>\n\nVous n\'avez aucune activité d\'investissement pour le moment.';
    } else {
      investmentsMessage = '<b>📈 VOS 10 DERNIÈRES TRANSACTIONS</b>\n\n';
      
      transactions.rows.forEach((t, index) => {
        const typeIcon = t.type === 'daily_earning' ? '💰' : 
                        t.type === 'deposit' ? '📥' : 
                        t.type === 'withdrawal_request' ? '📤' : 
                        t.type === 'withdrawal' ? '🏦' :
                        t.type === 'transfer' ? '🔄' :
                        t.type === 'plan_activation' ? '⚡' : 
                        t.type === 'bonus' ? '🎁' :
                        t.type === 'referral_earning' ? '👥' : '📊';
        const sign = parseFloat(t.amount) >= 0 ? '+' : '';
        const date = new Date(t.created_at).toLocaleDateString();
        
        investmentsMessage += `${index + 1}. ${typeIcon} <b>${sign}${parseFloat(t.amount).toFixed(4)} SOL</b> ($${convertSOLtoUSDT(Math.abs(parseFloat(t.amount))).toFixed(2)})\n`;
        investmentsMessage += `   📅 ${date}\n`;
        investmentsMessage += `   📝 ${t.description}\n\n`;
      });
    }

    // Ajouter les statistiques
    investmentsMessage += `<b>📊 STATISTIQUES :</b>\n`;
    investmentsMessage += `• Total gains trading : ${user.total_earnings_since_start || 0} SOL\n`;
    investmentsMessage += `• Total gains parrainage : ${user.referral_earnings_total || 0} SOL\n`;
    investmentsMessage += `• Total déposé : ${user.deposited || 0} SOL\n`;
    investmentsMessage += `• Total retiré : ${user.total_withdrawn || 0} SOL`;

    const buttons = [
      [
        { text: '🎯 PLANS', callback_data: 'plans_menu' },
        { text: '📊 TABLEAU DE BORD', callback_data: 'dashboard' }
      ],
      [{ text: '◀️ MENU PRINCIPAL', callback_data: 'main_menu' }]
    ];

    try {
      await bot.editMessageText(investmentsMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.sendMessage(chatId, investmentsMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('showMyInvestments error:', error.message);
  }
}

async function showWithdrawalHistory(chatId, messageId) {
  try {
    const withdrawals = await pool.query(
      'SELECT * FROM withdrawals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10', 
      [chatId]
    );

    let historyMessage = '';
    if (withdrawals.rows.length === 0) {
      historyMessage = '<b>📭 AUCUN HISTORIQUE DE RETRAIT</b>\n\nVous n\'avez effectué aucun retrait pour le moment.';
    } else {
      historyMessage = '<b>📜 VOS 10 DERNIERS RETRAITS</b>\n\n';
      
      withdrawals.rows.forEach((w, index) => {
        const statusIcon = w.status === 'approved' ? '✅' : w.status === 'rejected' ? '❌' : w.status === 'cancelled' ? '🚫' : '⏳';
        const statusText = w.status === 'approved' ? 'Approuvé' : w.status === 'rejected' ? 'Rejeté' : w.status === 'cancelled' ? 'Annulé' : 'En attente';
        const date = new Date(w.created_at).toLocaleDateString();
        
        historyMessage += `${index + 1}. ${statusIcon} <b>${parseFloat(w.amount).toFixed(4)} SOL</b> ($${convertSOLtoUSDT(parseFloat(w.amount)).toFixed(2)})\n`;
        historyMessage += `   📅 ${date}\n`;
        historyMessage += `   📍 ${w.address.substring(0, 15)}...\n`;
        historyMessage += `   📋 Statut : ${statusText}\n`;
        if (w.fees > 0) {
          historyMessage += `   ⚡ Frais : ${parseFloat(w.fees).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(w.fees)).toFixed(2)})\n`;
        }
        if (w.net_amount > 0) {
          historyMessage += `   🏦 Net : ${parseFloat(w.net_amount).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(w.net_amount)).toFixed(2)})\n`;
        }
        if (w.txid) {
          historyMessage += `   🔗 TXID : ${w.txid.substring(0, 20)}...\n`;
        }
        historyMessage += '\n';
      });
    }

    const buttons = [
      [
        { text: '🏦 NOUVEAU RETRAIT', callback_data: 'make_withdrawal' },
        { text: '📊 TABLEAU DE BORD', callback_data: 'dashboard' }
      ],
      [{ text: '◀️ RETOUR', callback_data: 'main_menu' }]
    ];

    try {
      await bot.editMessageText(historyMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.sendMessage(chatId, historyMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('showWithdrawalHistory error:', error.message);
  }
}

async function comparePlans(chatId, messageId) {
  try {
    let compareMessage = `<b>📊 COMPARAISON DES PLANS 📈</b>\n\n`;

    compareMessage += `<pre>`;
    compareMessage += `┌──────────────┬────────────┬──────────────┬─────────┬────────────┬──────────────┬─────────┐\n`;
    compareMessage += `│     Plan     │   Prix     │    Quotidien │   ROI   │   Durée    │ Min Retrait  │  Paires │\n`;
    compareMessage += `├──────────────┼────────────┼──────────────┼─────────┼────────────┼──────────────┼─────────┤\n`;
    compareMessage += `│ 🆓 Gratuit   │   0 SOL    │   0.005 SOL  │  350%   │ 14 jours   │  0.02 SOL    │   10    │\n`;
    compareMessage += `│ 🔍 Découverte│  0.1 SOL   │   0.005 SOL  │  150%   │ 30 jours   │  0.05 SOL    │   12    │\n`;
    compareMessage += `│ 🥉 Basique   │  0.5 SOL   │   0.025 SOL  │  150%   │ 30 jours   │  0.1 SOL     │   15    │\n`;
    compareMessage += `│ 🚀 Starter    │  1 SOL     │   0.05 SOL   │  150%   │ 30 jours   │  0.2 SOL     │   18    │\n`;
    compareMessage += `│ ⚡ Avancé     │  1.5 SOL   │   0.075 SOL  │  150%   │ 30 jours   │  0.3 SOL     │   22    │\n`;
    compareMessage += `│ 🥈 Pro       │  2 SOL     │   0.10 SOL   │  150%   │ 30 jours   │  0.5 SOL     │   25    │\n`;
    compareMessage += `│ 💎 Expert    │  4 SOL     │   0.20 SOL   │  150%   │ 30 jours   │  1 SOL       │   30    │\n`;
    compareMessage += `│ 🥇 VIP       │  10 SOL    │   0.50 SOL   │  150%   │ 30 jours   │  2 SOL       │   35    │\n`;
    compareMessage += `└──────────────┴────────────┴──────────────┴─────────┴────────────┴──────────────┴─────────┘\n`;
    compareMessage += `</pre>\n\n`;

    compareMessage += `<b>📈 ANALYSE DE RENTABILITÉ :</b>\n`;
    compareMessage += `• <b>Gratuit :</b> Testez la plateforme 14 jours (0.07 SOL total)\n`;
    compareMessage += `• <b>Découverte :</b> Récupérez 0.15 SOL en 30 jours\n`;
    compareMessage += `• <b>Basique :</b> Récupérez 0.75 SOL en 30 jours\n`;
    compareMessage += `• <b>Starter :</b> Récupérez 1.5 SOL en 30 jours\n`;
    compareMessage += `• <b>Avancé :</b> Récupérez 2.25 SOL en 30 jours\n`;
    compareMessage += `• <b>Pro :</b> Récupérez 3 SOL en 30 jours\n`;
    compareMessage += `• <b>Expert :</b> Récupérez 6 SOL en 30 jours\n`;
    compareMessage += `• <b>VIP :</b> Récupérez 15 SOL en 30 jours\n\n`;

    compareMessage += `<b>⏱️ TEMPS DE RÉCUPÉRATION :</b>\n`;
    compareMessage += `• Découverte : 20 jours\n`;
    compareMessage += `• Basique : 20 jours\n`;
    compareMessage += `• Starter : 20 jours\n`;
    compareMessage += `• Avancé : 20 jours\n`;
    compareMessage += `• Pro : 20 jours\n`;
    compareMessage += `• Expert : 20 jours\n`;
    compareMessage += `• VIP : 20 jours\n\n`;

    compareMessage += `<b>⏰ DURÉE DES SESSIONS :</b>\n`;
    compareMessage += `• Gratuit : 2 minutes\n`;
    compareMessage += `• Découverte : 2.5 minutes\n`;
    compareMessage += `• Basique : 3 minutes\n`;
    compareMessage += `• Starter : 3.5 minutes\n`;
    compareMessage += `• Avancé : 4 minutes\n`;
    compareMessage += `• Pro : 4.5 minutes\n`;
    compareMessage += `• Expert : 5 minutes\n`;
    compareMessage += `• VIP : 6 minutes\n\n`;

    compareMessage += `<b>💡 RECOMMANDATIONS :</b>\n`;
    compareMessage += `• Débutant : Commencez avec l'Essai Gratuit\n`;
    compareMessage += `• Petit investisseur : Choisissez Découverte\n`;
    compareMessage += `• Intermédiaire : Passez à Starter ou Avancé\n`;
    compareMessage += `• Investisseur sérieux : Choisissez Pro ou Expert\n`;
    compareMessage += `• Professionnel : Choisissez VIP\n\n`;
    
    compareMessage += `<i>💎 Vous pouvez cumuler plusieurs plans pour maximiser vos gains !</i>`;

    const buttons = [
      [
        { text: '🆓 GRATUIT', callback_data: 'show_free_plan' },
        { text: '🔍 DÉCOUVERTE', callback_data: 'show_discovery_plan' }
      ],
      [
        { text: '🥉 BASIQUE', callback_data: 'show_basic_plan' },
        { text: '🚀 STARTER', callback_data: 'show_starter_plan' }
      ],
      [
        { text: '⚡ AVANCÉ', callback_data: 'show_advanced_plan' },
        { text: '🥈 PRO', callback_data: 'show_pro_plan' }
      ],
      [
        { text: '💎 EXPERT', callback_data: 'show_expert_plan' },
        { text: '🥇 VIP', callback_data: 'show_vip_plan' }
      ],
      [
        { text: '◀️ RETOUR', callback_data: 'plans_menu' },
        { text: '🏠 MENU', callback_data: 'main_menu' }
      ]
    ];

    try {
      await bot.editMessageText(compareMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.sendMessage(chatId, compareMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('comparePlans error:', error.message);
  }
}

async function showFeeCalculator(chatId, messageId) {
  try {
    const user = await getOrCreateUser(chatId);
    const mainBalance = parseFloat(user.main_balance) || 0;
    const mainUSDT = convertSOLtoUSDT(mainBalance);
    
    await updatePrices();
    
    const examples = [0.05, 0.1, 0.3, 0.5, 0.75, 1, 2];
    let examplesText = '';
    examples.forEach(amount => {
      const fees = calculateDynamicFees(amount);
      examplesText += `\n• ${amount} SOL → ${fees.feesSOL} SOL frais ($${fees.feesUSD.toFixed(4)}) → Recevez ${fees.netAmountSOL.toFixed(4)} SOL ($${fees.netAmountUSD.toFixed(4)})`;
    });
    
    let calculatorMessage = `<b>📊 CALCULATEUR DE FRAIS DYNAMIQUES ⚡</b>\n\n`;
    
    calculatorMessage += `<b>💰 Votre solde principal :</b> ${mainBalance.toFixed(4)} SOL ($${mainUSDT.toFixed(2)})\n`;
    calculatorMessage += `<b>📈 Prix SOL actuel (temps réel) :</b> $${SOL_PRICE.toFixed(4)}\n\n`;
    
    calculatorMessage += `<b>📋 STRUCTURE DES FRAIS :</b>\n`;
    calculatorMessage += `• ≤ 0.1 SOL : 0.001 SOL frais\n`;
    calculatorMessage += `• ≤ 0.5 SOL : 0.002 SOL frais\n`;
    calculatorMessage += `• ≤ 1 SOL : 0.003 SOL frais\n`;
    calculatorMessage += `• > 1 SOL : 0.005 SOL frais (max)\n\n`;
    
    calculatorMessage += `<b>⚠️ AJUSTEMENTS :</b>\n`;
    calculatorMessage += `• Minimum net après frais : ${MIN_NET_AMOUNT} SOL\n`;
    calculatorMessage += `• Si net < ${MIN_NET_AMOUNT} SOL, frais ajustés\n\n`;
    
    calculatorMessage += `<b>🔢 EXEMPLES ($${SOL_PRICE.toFixed(4)}) :</b>${examplesText}\n\n`;
    
    calculatorMessage += `<b>💡 ASTUCES :</b>\n`;
    calculatorMessage += `• Retirez plus pour moins de frais %\n`;
    calculatorMessage += `• Frais avec prix SOL réel\n`;
    calculatorMessage += `• Toujours ≥ ${MIN_NET_AMOUNT} SOL net`;

    const buttons = [
      [
        { 
          text: `💰 0.1 SOL`, 
          callback_data: 'confirm_withdrawal_0.1' 
        },
        { 
          text: `💰 0.5 SOL`, 
          callback_data: 'confirm_withdrawal_0.5' 
        }
      ],
      [
        { 
          text: `💰 1 SOL`, 
          callback_data: 'confirm_withdrawal_1' 
        },
        { 
          text: '💳 PERSO', 
          callback_data: 'make_withdrawal' 
        }
      ],
      [
        { 
          text: '🔄 PRIX SOL', 
          callback_data: 'update_sol_price_user' 
        },
        { 
          text: '🏠 MENU', 
          callback_data: 'main_menu' 
        }
      ]
    ];

    try {
      await bot.editMessageText(calculatorMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.sendMessage(chatId, calculatorMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('showFeeCalculator error:', error.message);
  }
}

async function showHelpSupport(chatId, messageId) {
  try {
    let helpMessage = `<b>ℹ️ AIDE & SUPPORT 📞</b>\n\n`;
    
    helpMessage += `<b>🤖 QU'EST-CE QUE CE BOT ?</b>\n`;
    helpMessage += `Plateforme de trading algorithmique qui génère un revenu passif grâce à l'IA.\n\n`;
    
    helpMessage += `<b>🎯 COMMENT ÇA MARCHE ?</b>\n`;
    helpMessage += `1. Choisissez un plan d'investissement\n`;
    helpMessage += `2. Payez directement via NowPayments\n`;
    helpMessage += `3. Le plan s'active automatiquement\n`;
    helpMessage += `4. Commencez à trader depuis le menu Trading\n`;
    helpMessage += `5. Nos robots tradent pour vous\n`;
    helpMessage += `6. Retirez vos profits quand vous voulez\n\n`;
    
    helpMessage += `<b>💰 PLANS DISPONIBLES :</b>\n`;
    helpMessage += `• Essai Gratuit : 0.005 SOL/jour (350% ROI sur 14 jours)\n`;
    helpMessage += `• Découverte (0.1 SOL) : 0.005 SOL/jour (150% ROI)\n`;
    helpMessage += `• Basique (0.5 SOL) : 0.025 SOL/jour (150% ROI)\n`;
    helpMessage += `• Starter (1 SOL) : 0.05 SOL/jour (150% ROI)\n`;
    helpMessage += `• Avancé (1.5 SOL) : 0.075 SOL/jour (150% ROI)\n`;
    helpMessage += `• Pro (2 SOL) : 0.10 SOL/jour (150% ROI)\n`;
    helpMessage += `• Expert (4 SOL) : 0.20 SOL/jour (150% ROI)\n`;
    helpMessage += `• VIP (10 SOL) : 0.50 SOL/jour (150% ROI)\n\n`;
    
    helpMessage += `<b>🤖 TRADING :</b>\n`;
    helpMessage += `• Durée : ${PLANS.free.session_duration / 60}-${PLANS.vip.session_duration / 60} minutes par session\n`;
    helpMessage += `• Fréquence : Une fois toutes les 24h\n`;
    helpMessage += `• Processus : Simulation temps réel avec ${PLANS.free.pairs}-${PLANS.vip.pairs} trades\n`;
    helpMessage += `• Résultats : Gains garantis = quotidien de votre plan\n\n`;
    
    helpMessage += `<b>👥 PARRAINAGE :</b>\n`;
    helpMessage += `Gagnez 10% des achats de plans de vos filleuls.\n\n`;
    
    helpMessage += `<b>⚠️ RESTRICTIONS PLAN GRATUIT :</b>\n`;
    helpMessage += `• Valable 14 jours seulement\n`;
    helpMessage += `• Besoin de 3 parrainages valides pour retirer\n`;
    helpMessage += `• Parrainages valides = parrainages avec plans payants\n`;
    helpMessage += `• Alternative : Passez à n'importe quel plan payant\n\n`;
    
    helpMessage += `<b>🏦 RETRAITS - FRAIS DYNAMIQUES :</b>\n`;
    helpMessage += `• Minimum : Varie selon le plan\n`;
    helpMessage += `• Minimum net après frais : ${MIN_NET_AMOUNT} SOL\n`;
    helpMessage += `• Délai : 24h entre les retraits\n`;
    helpMessage += `• Processus : Automatique en 5 minutes\n`;
    helpMessage += `• Frais : 0.001-0.005 SOL déduits du retrait\n`;
    helpMessage += `• Max retraits/jour : Varie selon le plan\n\n`;
    
    helpMessage += `<b>💼 SYSTÈME MULTI-COMPTES :</b>\n`;
    helpMessage += `• Compte Principal : Pour retraits et gains trading\n`;
    helpMessage += `• Compte Trading : Gains totaux depuis le début\n`;
    helpMessage += `• Compte Parrainage : Gains de parrainage totaux\n\n`;
    
    helpMessage += `<b>📞 CONTACT :</b>\n`;
    helpMessage += `• Support : @${SUPPORT_USERNAME}\n`;
    helpMessage += `• Communauté : ${COMMUNITY_LINK}\n`;
    helpMessage += `• Dépôts manuels : ${DEPOSIT_WALLET}\n\n`;
    
    helpMessage += `<b>💡 ASTUCES :</b>\n`;
    helpMessage += `1. Commencez avec le plan gratuit\n`;
    helpMessage += `2. Configurez votre wallet Solana\n`;
    helpMessage += `3. Parrainez activement\n`;
    helpMessage += `4. Réinvestissez vos gains\n`;
    helpMessage += `5. Rejoignez notre communauté\n\n`;
    
    helpMessage += `<i>🚀 Cumulez plusieurs plans pour maximiser vos revenus !</i>`;

    const buttons = [
      [
        { text: '🎯 PLANS', callback_data: 'plans_menu' },
        { text: '🏦 RETRAITS', callback_data: 'make_withdrawal' }
      ],
      [
        { text: '👥 PARRAINAGE', callback_data: 'referral_menu' },
        { text: '📊 TABLEAU', callback_data: 'dashboard' }
      ],
      [
        { text: '👥 COMMUNAUTÉ', url: COMMUNITY_LINK },
        { text: '💼 WALLET', callback_data: 'wallet_menu' }
      ],
      [{ text: '◀️ MENU', callback_data: 'main_menu' }]
    ];

    try {
      await bot.editMessageText(helpMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.editMessageText(helpMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('showHelpSupport error:', error.message);
    
    try {
      await bot.sendMessage(chatId, 
        'Une erreur est survenue lors du chargement de l\'aide. Veuillez réessayer.'
      );
    } catch (sendError) {
      console.error('Erreur envoi message:', sendError.message);
    }
  }
}

// ==================== FONCTIONS ADMIN ====================

async function showAdminPanel(chatId, messageId) {
  try {
    if (chatId !== ADMIN_ID) {
      await bot.sendMessage(chatId, '<b>❌ ACCÈS REFUSÉ</b>', { parse_mode: 'HTML' });
      return;
    }

    let adminMessage = `<b>👑 PANEL ADMINISTRATEUR 🚀</b>\n\n`;
    
    adminMessage += `<b>⚙️ COMMANDES DISPONIBLES :</b>\n`;
    adminMessage += `<code>/stats</code> - Statistiques détaillées\n`;
    adminMessage += `<code>/user ID</code> - Voir infos utilisateur\n`;
    adminMessage += `<code>/pending</code> - Voir retraits en attente\n`;
    adminMessage += `<code>/broadcast message</code> - Envoyer à tous\n`;
    adminMessage += `<code>/solana_status</code> - Vérifier compte Solana\n`;
    adminMessage += `<code>/update_sol_price</code> - Mettre à jour prix SOL\n`;
    adminMessage += `<code>/solprice</code> - Voir prix SOL\n`;
    adminMessage += `<code>/approve ID</code> - Approuver retrait manuellement\n`;
    adminMessage += `<code>/reject ID raison</code> - Rejeter retrait\n`;
    adminMessage += `<code>/hold ID</code> - Mettre retrait en attente\n`;
    adminMessage += `<code>/setbalance ID SOL compte</code> - Modifier solde utilisateur\n`;
    adminMessage += `<code>/addbonus ID SOL raison</code> - Ajouter bonus\n`;
    adminMessage += `<code>/removeuser ID</code> - Supprimer utilisateur\n`;
    adminMessage += `<code>/resetplan ID</code> - Réinitialiser plan utilisateur\n`;
    adminMessage += `<code>/listusers</code> - Lister tous les utilisateurs\n`;
    adminMessage += `<code>/searchuser query</code> - Rechercher utilisateur\n`;
    adminMessage += `<code>/exportdata</code> - Exporter données\n\n`;
    
    adminMessage += `<b>🔧 GESTION :</b>\n`;
    adminMessage += `• ✅ Retraits automatiques (5 min délai)\n`;
    adminMessage += `• ✅ Approubation manuelle disponible\n`;
    adminMessage += `• 📊 Analytics avancés\n`;
    adminMessage += `• 💰 Système de frais dynamiques activé\n`;
    adminMessage += `• 👥 Système de codes de parrainage actif\n\n`;
    
    adminMessage += `<b>⚠️ STATUT SYSTÈME :</b>\n`;
    adminMessage += `• Retraits : ${WITHDRAWALS_ENABLED ? '✅ Activés' : '❌ Désactivés'}\n`;
    adminMessage += `• Prix SOL : $${SOL_PRICE.toFixed(4)}\n`;
    adminMessage += `• Minimum net après frais : ${MIN_NET_AMOUNT} SOL\n`;
    adminMessage += `• Statut : ✅ <b>OPÉRATIONNEL</b>`;

    const buttons = [
      [
        { text: '📋 RETRAITS', callback_data: 'admin_pending' },
        { text: '👥 UTILISATEURS', callback_data: 'admin_users' }
      ],
      [
        { text: '📊 STATS', callback_data: 'admin_stats' },
        { text: '📢 DIFFUSER', callback_data: 'admin_broadcast' }
      ],
      [
        { text: WITHDRAWALS_ENABLED ? '⏸️ RETRAITS' : '▶️ RETRAITS', 
          callback_data: WITHDRAWALS_ENABLED ? 'admin_disable_withdrawals' : 'admin_enable_withdrawals' }
      ],
      [
        { text: '🔧 OUTILS', callback_data: 'admin_tools' },
        { text: '📁 EXPORTER', callback_data: 'admin_export' }
      ],
      [{ text: '◀️ MENU', callback_data: 'main_menu' }]
    ];

    try {
      await bot.editMessageText(adminMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } catch (error) {
      await bot.sendMessage(chatId, adminMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('showAdminPanel error:', error.message);
  }
}

async function handleAdminCallback(data, chatId, messageId, callbackQueryId) {
  if (chatId !== ADMIN_ID) {
    await bot.sendMessage(chatId, '❌ Accès refusé');
    return;
  }
  
  try {
    if (data === 'admin_panel') {
      await showAdminPanel(chatId, messageId);
    } else if (data === 'admin_pending') {
      await adminShowPending(chatId, messageId);
    } else if (data === 'admin_users') {
      await adminShowUsers(chatId, messageId);
    } else if (data === 'admin_stats') {
      await adminShowStats(chatId, messageId);
    } else if (data === 'admin_broadcast') {
      await bot.sendMessage(chatId, '📢 Utilisez la commande <code>/broadcast message</code> pour diffuser un message.', { parse_mode: 'HTML' });
    } else if (data === 'admin_disable_withdrawals') {
      WITHDRAWALS_ENABLED = false;
      await bot.sendMessage(chatId, '✅ Retraits désactivés');
    } else if (data === 'admin_enable_withdrawals') {
      WITHDRAWALS_ENABLED = true;
      await bot.sendMessage(chatId, '✅ Retraits activés');
    } else if (data === 'admin_tools') {
      await showAdminTools(chatId, messageId);
    } else if (data === 'admin_export') {
      await exportData(chatId);
    }
  } catch (error) {
    console.error('Admin callback error:', error.message);
  }
}

async function showAdminTools(chatId, messageId) {
  try {
    let toolsMessage = `<b>🔧 OUTILS ADMIN AVANCÉS</b>\n\n`;
    
    toolsMessage += `<b>📋 MODIFICATION DE SOLDES :</b>\n`;
    toolsMessage += `<code>/setbalance ID SOL compte</code> - Définir solde\n`;
    toolsMessage += `Ex: <code>/setbalance 12345 10 main</code> - Définit solde principal à 10 SOL\n`;
    toolsMessage += `Comptes: main, trading, referral, all\n\n`;
    
    toolsMessage += `<b>🎁 AJOUT DE BONUS :</b>\n`;
    toolsMessage += `<code>/addbonus ID SOL raison</code> - Ajouter bonus\n`;
    toolsMessage += `Ex: <code>/addbonus 12345 1 "Bonus fidélité"</code>\n\n`;
    
    toolsMessage += `<b>🔄 GESTION UTILISATEURS :</b>\n`;
    toolsMessage += `<code>/resetplan ID</code> - Réinitialiser plan\n`;
    toolsMessage += `<code>/removeuser ID</code> - Supprimer utilisateur\n`;
    toolsMessage += `<code>/changewallet ID adresse</code> - Changer wallet\n\n`;
    
    toolsMessage += `<b>🔍 RECHERCHE :</b>\n`;
    toolsMessage += `<code>/searchuser query</code> - Rechercher par ID, nom, wallet\n`;
    toolsMessage += `<code>/listusers page</code> - Lister utilisateurs (20/page)\n\n`;
    
    toolsMessage += `<b>📊 ANALYSE :</b>\n`;
    toolsMessage += `<code>/userstats ID</code> - Statistiques détaillées utilisateur\n`;
    toolsMessage += `<code>/planstats plan</code> - Statistiques par plan\n\n`;
    
    toolsMessage += `<b>⚠️ AVERTISSEMENT :</b> Utilisez ces commandes avec prudence.`;

    const buttons = [
      [{ text: '◀️ RETOUR ADMIN', callback_data: 'admin_panel' }],
      [{ text: '🏠 MENU PRINCIPAL', callback_data: 'main_menu' }]
    ];

    if (messageId) {
      await bot.editMessageText(toolsMessage, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } else {
      await bot.sendMessage(chatId, toolsMessage, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('showAdminTools error:', error.message);
  }
}

async function adminShowPending(chatId, messageId) {
  try {
    if (chatId !== ADMIN_ID) {
      await bot.sendMessage(chatId, '❌ Accès refusé');
      return;
    }
    
    const withdrawals = await pool.query(`SELECT * FROM withdrawals WHERE status = 'pending' ORDER BY created_at DESC`);
    
    if (withdrawals.rows.length === 0) {
      return bot.sendMessage(chatId, '<b>✅ AUCUN RETRAIT EN ATTENTE</b>\n\nToutes les demandes ont été traitées.', { parse_mode: 'HTML' });
    }
    
    let message = `<b>⏳ RETRAITS EN ATTENTE (${withdrawals.rows.length})</b>\n\n`;
    
    for (const w of withdrawals.rows) {
      const user = await getOrCreateUser(w.user_id);
      message += `<b>📋 ID :</b> #${w.id}\n`;
      message += `<b>👤 Utilisateur :</b> ID: ${w.user_id} (${user.username || 'Pas de nom'})\n`;
      message += `<b>💰 Montant :</b> ${parseFloat(w.amount).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(w.amount)).toFixed(2)})\n`;
      message += `<b>📈 Prix SOL :</b> $${SOL_PRICE.toFixed(4)}\n`;
      message += `<b>⚡ Frais :</b> ${parseFloat(w.fees).toFixed(4)} SOL\n`;
      message += `<b>🏦 Net :</b> ${parseFloat(w.net_amount).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(w.net_amount)).toFixed(2)})\n`;
      message += `<b>📍 Wallet :</b> <code>${w.address}</code>\n`;
      message += `<b>📅 Demandé :</b> ${new Date(w.created_at).toLocaleDateString()}\n`;
      message += `<b>🔧 Actions :</b> \n`;
      
      const buttons = [
        [
          { text: '✅ Approuver', callback_data: `admin_approve_withdrawal_${w.id}` },
          { text: '❌ Rejeter', callback_data: `admin_reject_withdrawal_${w.id}` }
        ]
      ];
      
      await bot.sendMessage(chatId, 
        `<b>📋 DEMANDE DE RETRAIT #${w.id}</b>\n\n` +
        `👤 <b>Utilisateur :</b> ID ${w.user_id}\n` +
        `💰 <b>Montant :</b> ${parseFloat(w.amount).toFixed(4)} SOL\n` +
        `🏦 <b>Net :</b> ${parseFloat(w.net_amount).toFixed(4)} SOL\n` +
        `📍 <b>Wallet :</b> ${w.address.substring(0, 20)}...`,
        {
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard: buttons }
        }
      );
    }
    
  } catch (error) {
    console.error('adminShowPending error:', error.message);
  }
}

async function processAdminWithdrawalAction(chatId, withdrawalId, action) {
  try {
    if (action === 'approve') {
      await bot.sendMessage(chatId, `Approbation du retrait #${withdrawalId}...`);
      await processAutomaticWithdrawal(withdrawalId);
    } else if (action === 'reject') {
      // Demander la raison du rejet
      setUserState(chatId, 'admin_reject_reason', { withdrawalId });
      await bot.sendMessage(chatId, 
        `<b>❌ REJET DE RETRAIT #${withdrawalId}</b>\n\n` +
        `Veuillez entrer la raison du rejet :`,
        { parse_mode: 'HTML' }
      );
    }
  } catch (error) {
    console.error('processAdminWithdrawalAction error:', error.message);
  }
}

// Gestion de l'état pour le rejet admin
bot.on('message', async (msg) => {
  try {
    const chatId = msg.chat.id;
    const text = msg.text;
    
    if (!text || text.startsWith('/')) {
      return;
    }
    
    const userState = getUserState(chatId);
    
    if (userState && userState.state === 'admin_reject_reason' && chatId === ADMIN_ID) {
      const withdrawalId = userState.data.withdrawalId;
      const reason = text;
      
      // Rejeter le retrait
      const withdrawal = await pool.query('SELECT * FROM withdrawals WHERE id = $1', [withdrawalId]);
      
      if (withdrawal.rows.length === 0) {
        await bot.sendMessage(chatId, `❌ Retrait #${withdrawalId} non trouvé`);
        clearUserState(chatId);
        return;
      }
      
      await pool.query('UPDATE withdrawals SET status = $1, admin_notes = $2 WHERE id = $3', 
        ['rejected', reason, withdrawalId]);
      
      const user = await getOrCreateUser(withdrawal.rows[0].user_id);
      const newBalance = (parseFloat(user.main_balance) || 0) + parseFloat(withdrawal.rows[0].amount);
      
      await updateUser(withdrawal.rows[0].user_id, {
        main_balance: newBalance,
        withdrawal_status: 'none',
        withdrawal_pending: 0
      });
      
      await addTransaction(withdrawal.rows[0].user_id, 'refund', parseFloat(withdrawal.rows[0].amount), `Retrait #${withdrawalId} rejeté - Remboursé`);
      
      await bot.sendMessage(withdrawal.rows[0].user_id,
        `<b>❌ RETRAIT REJETÉ</b>\n\n` +
        `Votre retrait de ${parseFloat(withdrawal.rows[0].amount)} SOL ($${convertSOLtoUSDT(parseFloat(withdrawal.rows[0].amount)).toFixed(2)}) a été rejeté.\n` +
        `<b>💰 Remboursé :</b> ${parseFloat(withdrawal.rows[0].amount)} SOL ($${convertSOLtoUSDT(parseFloat(withdrawal.rows[0].amount)).toFixed(2)})\n` +
        `<b>💳 Nouveau solde principal :</b> ${newBalance.toFixed(4)} SOL ($${convertSOLtoUSDT(newBalance).toFixed(2)})\n\n` +
        `<b>⚠️ Raison :</b> ${reason}\n` +
        `<b>📞 Contactez le support pour plus d'informations.</b>`,
        { parse_mode: 'HTML' }
      );
      
      await bot.sendMessage(chatId, `<b>✅ Retrait #${withdrawalId} rejeté et utilisateur remboursé.</b>`, { parse_mode: 'HTML' });
      clearUserState(chatId);
    }
  } catch (error) {
    console.error('Admin rejection error:', error.message);
  }
});

async function adminShowUsers(chatId, messageId) {
  try {
    if (chatId !== ADMIN_ID) {
      await bot.sendMessage(chatId, '❌ Accès refusé');
      return;
    }
    
    const users = await pool.query(`SELECT user_id, username, main_balance, trading_balance, referral_balance, referrals, valid_referrals, deposited, referral_code, wallet, created_at FROM users ORDER BY created_at DESC LIMIT 20`);
    
    let message = `<b>👥 20 DERNIERS UTILISATEURS</b>\n\n`;
    
    users.rows.forEach((user, index) => {
      const totalBalance = getTotalBalance(user);
      message += `${index + 1}. <b>ID :</b> ${user.user_id}\n`;
      message += `   👤 ${user.username || 'Pas de nom'}\n`;
      message += `   💰 Total : ${totalBalance.toFixed(4)} SOL\n`;
      message += `   📊 ${user.referrals || 0} parrainages (${user.valid_referrals || 0} valides)\n`;
      message += `   🔑 Code : ${user.referral_code || 'N/A'}\n`;
      message += `   🏦 Wallet : ${user.wallet ? '✅' : '❌'}\n`;
      message += `   📅 ${new Date(user.created_at).toLocaleDateString()}\n`;
      message += `   ⚡ <code>/user ${user.user_id}</code> | <code>/setbalance ${user.user_id} 0 main</code>\n`;
      message += `─────────────────────\n`;
    });
    
    const buttons = [
      [{ text: '📊 STATISTIQUES', callback_data: 'admin_stats' }],
      [{ text: '🔧 OUTILS', callback_data: 'admin_tools' }],
      [{ text: '◀️ RETOUR ADMIN', callback_data: 'admin_panel' }]
    ];
    
    if (messageId) {
      await bot.editMessageText(message, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } else {
      await bot.sendMessage(chatId, message, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('adminShowUsers error:', error.message);
  }
}

// Ajoutez cette fonction dans votre code
async function processReferralBonusOnPayment(paymentData, planKey, amountSOL) {
  try {
    const user = await getUser(paymentData.user_id);
    const plan = PLANS[planKey];
    
    if (!user.referrer) {
      console.log('⚠️ Aucun parrain pour cet utilisateur');
      return;
    }
    
    // Calcul du bonus (10%)
    const bonus = amountSOL * 0.10;
    
    // 1. Enregistrer le bonus
    await pool.query(
      `INSERT INTO referral_earnings (referrer_id, referral_id, level, amount, amount_usdt, description) 
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        user.referrer, 
        paymentData.user_id, 
        1, 
        bonus, 
        convertSOLtoUSDT(bonus), 
        `Bonus parrainage - Achat plan ${plan.name} de ${amountSOL} SOL`
      ]
    );
    
    // 2. Créditer et transférer automatiquement
    const referrer = await getUser(user.referrer);
    
    // Transférer DIRECTEMENT au compte principal
    const newMainBalance = (parseFloat(referrer.main_balance) || 0) + bonus;
    const newReferralEarnings = (parseFloat(referrer.referral_earnings_total) || 0) + bonus;
    
    await updateUser(user.referrer, {
      main_balance: newMainBalance, // Directement sur main_balance
      referral_earnings_total: newReferralEarnings
    });
    
    // 3. Transaction
    await addTransaction(
      user.referrer, 
      'referral_earning', 
      bonus, 
      `Bonus parrainage - ${plan.name} acheté par ${paymentData.user_id}`
    );
    
    // 4. Marquer comme parrainage valide
    await markReferralAsValid(user.referrer, paymentData.user_id, planKey);
    
    // 5. Notification
    try {
      await bot.sendMessage(user.referrer,
        `<b>💰 BONUS DE PARRAINAGE AUTOMATIQUE !</b>\n\n` +
        `🎯 Votre filleul a acheté le plan <b>${plan.name}</b>\n` +
        `👤 ID Filleul : ${paymentData.user_id}\n` +
        `💵 Montant achat : ${amountSOL.toFixed(4)} SOL\n` +
        `🎁 <b>Votre bonus (10%) :</b> ${bonus.toFixed(4)} SOL ($${convertSOLtoUSDT(bonus).toFixed(2)})\n\n` +
        `✅ <b>BONUS AUTOMATIQUEMENT TRANSFÉRÉ À VOTRE COMPTE PRINCIPAL !</b>\n` +
        `🏦 <b>Nouveau solde principal :</b> ${newMainBalance.toFixed(4)} SOL ($${convertSOLtoUSDT(newMainBalance).toFixed(2)})\n` +
        `📊 <b>Total gains parrainage :</b> ${newReferralEarnings.toFixed(4)} SOL`,
        { parse_mode: 'HTML' }
      );
    } catch (notifyError) {
      console.error('Erreur notification:', notifyError.message);
    }
    
    console.log(`✅ Bonus parrainage de ${bonus.toFixed(4)} SOL transféré au parrain ${user.referrer}`);
    
  } catch (error) {
    console.error('❌ Erreur traitement bonus parrainage:', error.message);
  }
}

async function adminShowStats(chatId, messageId) {
  try {
    if (chatId !== ADMIN_ID) {
      await bot.sendMessage(chatId, '❌ Accès refusé');
      return;
    }
    
    const stats = await pool.query(`
      SELECT 
        COUNT(*) as total_users,
        SUM(deposited) as total_deposits,
        SUM(main_balance) as total_main_balance,
        SUM(trading_balance) as total_trading_balance,
        SUM(referral_balance) as total_referral_balance,
        SUM(referral_earnings_total) as total_referral_earnings,
        SUM(total_earnings_since_start) as total_earnings_since_start,
        SUM(valid_referrals) as total_valid_referrals,
        (SELECT COUNT(*) FROM withdrawals WHERE status = 'approved') as approved_withdrawals,
        (SELECT SUM(amount) FROM withdrawals WHERE status = 'approved') as total_withdrawn,
        (SELECT SUM(fees) FROM withdrawals WHERE status = 'approved') as total_fees,
        (SELECT COUNT(*) FROM withdrawals WHERE status = 'pending') as pending_withdrawals,
        (SELECT COUNT(*) FROM user_plans WHERE is_active = TRUE) as active_plans,
        (SELECT COUNT(*) FROM user_plans WHERE plan_key = 'free' AND is_active = TRUE) as free_plans,
        (SELECT COUNT(*) FROM user_plans WHERE plan_key = 'discovery' AND is_active = TRUE) as discovery_plans,
        (SELECT COUNT(*) FROM user_plans WHERE plan_key = 'basic' AND is_active = TRUE) as basic_plans,
        (SELECT COUNT(*) FROM user_plans WHERE plan_key = 'starter' AND is_active = TRUE) as starter_plans,
        (SELECT COUNT(*) FROM user_plans WHERE plan_key = 'advanced' AND is_active = TRUE) as advanced_plans,
        (SELECT COUNT(*) FROM user_plans WHERE plan_key = 'pro' AND is_active = TRUE) as pro_plans,
        (SELECT COUNT(*) FROM user_plans WHERE plan_key = 'expert' AND is_active = TRUE) as expert_plans,
        (SELECT COUNT(*) FROM user_plans WHERE plan_key = 'vip' AND is_active = TRUE) as vip_plans
      FROM users
    `);

    const statsData = stats.rows[0];
    const totalBalance = (parseFloat(statsData.total_main_balance) || 0) + (parseFloat(statsData.total_trading_balance) || 0) + (parseFloat(statsData.total_referral_balance) || 0);
    
    let message = `<b>📊 STATISTIQUES DÉTAILLÉES 📈</b>\n\n`;
    
    message += `<b>👥 UTILISATEURS :</b>\n`;
    message += `• Total : ${statsData.total_users || 0}\n`;
    message += `• Plans actifs : ${statsData.active_plans || 0}\n`;
    message += `• Essais gratuits : ${statsData.free_plans || 0}\n`;
    message += `• Découverte : ${statsData.discovery_plans || 0}\n`;
    message += `• Basique : ${statsData.basic_plans || 0}\n`;
    message += `• Starter : ${statsData.starter_plans || 0}\n`;
    message += `• Avancé : ${statsData.advanced_plans || 0}\n`;
    message += `• Pro : ${statsData.pro_plans || 0}\n`;
    message += `• Expert : ${statsData.expert_plans || 0}\n`;
    message += `• VIP : ${statsData.vip_plans || 0}\n\n`;
    
    message += `<b>💰 FINANCES :</b>\n`;
    message += `• Total déposé : ${(parseFloat(statsData.total_deposits) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(statsData.total_deposits) || 0).toFixed(2)})\n`;
    message += `• Total solde : ${totalBalance.toFixed(4)} SOL ($${convertSOLtoUSDT(totalBalance).toFixed(2)})\n`;
    message += `• Principal : ${(parseFloat(statsData.total_main_balance) || 0).toFixed(4)} SOL\n`;
    message += `• Trading : ${(parseFloat(statsData.total_trading_balance) || 0).toFixed(4)} SOL\n`;
    message += `• Parrainage : ${(parseFloat(statsData.total_referral_balance) || 0).toFixed(4)} SOL\n`;
    message += `• Gains parrainage : ${(parseFloat(statsData.total_referral_earnings) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(statsData.total_referral_earnings) || 0).toFixed(2)})\n`;
    message += `• Total gains depuis début : ${(parseFloat(statsData.total_earnings_since_start) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(statsData.total_earnings_since_start) || 0).toFixed(2)})\n`;
    message += `• Parrainages valides : ${statsData.total_valid_referrals || 0}\n\n`;
    
    message += `<b>🏦 RETRAITS :</b>\n`;
    message += `• Approuvés : ${statsData.approved_withdrawals || 0} (${(parseFloat(statsData.total_withdrawn) || 0).toFixed(4)} SOL)\n`;
    message += `• Frais collectés : ${(parseFloat(statsData.total_fees) || 0).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(statsData.total_fees) || 0).toFixed(2)})\n`;
    message += `• En attente : ${statsData.pending_withdrawals || 0}\n\n`;
    
    message += `<b>⚙️ SYSTÈME :</b>\n`;
    message += `• Retraits : ${WITHDRAWALS_ENABLED ? '✅ Activés' : '❌ Désactivés'}\n`;
    message += `• Prix SOL : $${SOL_PRICE.toFixed(4)}\n`;
    message += `• Minimum net après frais : ${MIN_NET_AMOUNT} SOL\n`;
    message += `• Statut : ✅ <b>OPÉRATIONNEL</b>`;

    const buttons = [
      [{ text: '👥 VOIR UTILISATEURS', callback_data: 'admin_users' }],
      [{ text: '◀️ RETOUR ADMIN', callback_data: 'admin_panel' }]
    ];

    if (messageId) {
      await bot.editMessageText(message, {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    } else {
      await bot.sendMessage(chatId, message, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'HTML'
      });
    }
  } catch (error) {
    console.error('adminShowStats error:', error.message);
  }
}

// ==================== COMMANDES ADMIN ====================

bot.onText(/\/stats/, async (msg) => {
  const chatId = msg.chat.id;
  
  if (chatId !== ADMIN_ID) {
    return bot.sendMessage(chatId, '❌ Accès refusé');
  }
  
  await adminShowStats(chatId, null);
});

bot.onText(/\/user (\d+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = parseInt(match[1]);
  
  if (chatId !== ADMIN_ID) {
    return bot.sendMessage(chatId, '❌ Accès refusé');
  }
  
  try {
    const user = await getUser(userId);
    
    if (!user) {
      return bot.sendMessage(chatId, `❌ Utilisateur ${userId} non trouvé`);
    }
    
    const withdrawals = await pool.query('SELECT * FROM withdrawals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 5', [userId]);
    const transactions = await pool.query('SELECT * FROM transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 5', [userId]);
    const validReferrals = await pool.query('SELECT * FROM valid_referrals WHERE referrer_id = $1 ORDER BY activated_at DESC LIMIT 5', [userId]);
    const payments = await pool.query('SELECT * FROM payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 5', [userId]);
    const userPlans = await pool.query('SELECT * FROM user_plans WHERE user_id = $1 ORDER BY activated_at DESC', [userId]);
    
    const totalBalance = getTotalBalance(user);
    
    let message = `<b>👤 DÉTAILS UTILISATEUR</b>\n\n`;
    message += `• <b>ID :</b> ${user.user_id}\n`;
    message += `• <b>Nom :</b> ${user.username || 'Aucun'}\n`;
    message += `• <b>Solde principal :</b> ${parseFloat(user.main_balance).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.main_balance)).toFixed(2)})\n`;
    message += `• <b>Solde trading :</b> ${parseFloat(user.trading_balance).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.trading_balance)).toFixed(2)})\n`;
    message += `• <b>Solde parrainage :</b> ${parseFloat(user.referral_balance).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.referral_balance)).toFixed(2)})\n`;
    message += `• <b>Total solde :</b> ${totalBalance.toFixed(4)} SOL ($${convertSOLtoUSDT(totalBalance).toFixed(2)})\n`;
    message += `• <b>Gains parrainage :</b> ${parseFloat(user.referral_earnings_total).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.referral_earnings_total)).toFixed(2)})\n`;
    message += `• <b>Total gains depuis début :</b> ${parseFloat(user.total_earnings_since_start).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.total_earnings_since_start)).toFixed(2)})\n`;
    message += `• <b>Total déposé :</b> ${parseFloat(user.deposited).toFixed(4)} SOL ($${convertSOLtoUSDT(parseFloat(user.deposited)).toFixed(2)})\n`;
    message += `• <b>Parrainages :</b> ${user.referrals || 0}\n`;
    message += `• <b>Parrainages valides :</b> ${user.valid_referrals || 0}/3\n`;
    message += `• <b>Parrain :</b> ${user.referrer || 'Aucun'}\n`;
    message += `• <b>Code parrainage :</b> ${user.referral_code || 'Aucun'}\n`;
    message += `• <b>Wallet :</b> ${user.wallet || 'Non configuré'}\n`;
    message += `• <b>Conditions plan gratuit remplies :</b> ${user.free_plan_requirements_met ? 'Oui' : 'Non'}\n`;
    message += `• <b>Créé :</b> ${new Date(user.created_at).toLocaleString()}\n\n`;
    
    if (userPlans.rows.length > 0) {
      message += `<b>📋 PLANS :</b>\n`;
      userPlans.rows.forEach(plan => {
        const planConfig = PLANS[plan.plan_key];
        message += `• ${planConfig.name}: ${plan.daily_earning} SOL/jour (${plan.is_active ? 'Actif' : 'Inactif'})\n`;
      });
      message += `\n`;
    }
    
    if (validReferrals.rows.length > 0) {
      message += `<b>✅ PARRAINAGES VALIDES :</b>\n`;
      validReferrals.rows.forEach(ref => {
        message += `• ${ref.referral_id} (${ref.referral_plan}) - ${new Date(ref.activated_at).toLocaleDateString()}\n`;
      });
      message += `\n`;
    }
    
    if (payments.rows.length > 0) {
      message += `<b>💰 5 DERNIERS PAIEMENTS :</b>\n`;
      payments.rows.forEach(p => {
        message += `• ${parseFloat(p.amount).toFixed(4)} SOL (${p.status}) - ${new Date(p.created_at).toLocaleDateString()}\n`;
      });
      message += `\n`;
    }
    
    if (withdrawals.rows.length > 0) {
      message += `<b>📜 5 DERNIERS RETRAITS :</b>\n`;
      withdrawals.rows.forEach(w => {
        message += `• #${w.id}: ${parseFloat(w.amount).toFixed(4)} SOL (${w.status}) - ${new Date(w.created_at).toLocaleDateString()}\n`;
      });
      message += `\n`;
    }
    
    if (transactions.rows.length > 0) {
      message += `<b>📈 5 DERNIÈRES TRANSACTIONS :</b>\n`;
      transactions.rows.forEach(t => {
        message += `• ${t.type}: ${parseFloat(t.amount).toFixed(4)} SOL - ${t.description}\n`;
      });
    }
    
    message += `\n<b>🔧 COMMANDES ADMIN :</b>\n`;
    message += `<code>/setbalance ${userId} 0 main</code> - Réinitialiser solde principal\n`;
    message += `<code>/setbalance ${userId} 0 trading</code> - Réinitialiser solde trading\n`;
    message += `<code>/setbalance ${userId} 0 referral</code> - Réinitialiser solde parrainage\n`;
    message += `<code>/addbonus ${userId} 1 "Bonus admin"</code> - Ajouter bonus\n`;
    
    await bot.sendMessage(chatId, message, { parse_mode: 'HTML' });
  } catch (error) {
    console.error('User info error:', error.message);
    await bot.sendMessage(chatId, `❌ Erreur : ${error.message}`);
  }
});

bot.onText(/\/broadcast (.+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  let message = match[1];
  
  if (chatId !== ADMIN_ID) {
    return bot.sendMessage(chatId, '❌ Accès refusé');
  }
  
  if (!message) {
    return bot.sendMessage(chatId, '❌ Utilisation : /broadcast votre message');
  }
  
  try {
    const users = await pool.query('SELECT user_id FROM users WHERE waitlist_access_granted = TRUE');
    
    let sent = 0;
    let failed = 0;
    
    let broadcastMessage = `<b>📢 ANNONCE IMPORTANTE</b>\n\n${message}`;
    
    for (const user of users.rows) {
      try {
        await bot.sendMessage(user.user_id, broadcastMessage, { parse_mode: 'HTML' });
        sent++;
        await new Promise(resolve => setTimeout(resolve, 100));
      } catch (error) {
        failed++;
      }
    }
    
    await bot.sendMessage(chatId, 
      `<b>✅ DIFFUSION TERMINÉE</b>\n\n` +
      `<b>📤 Envoyé :</b> ${sent} utilisateurs\n` +
      `<b>❌ Échoué :</b> ${failed} utilisateurs\n` +
      `<b>📊 Total :</b> ${users.rows.length} utilisateurs`,
      { parse_mode: 'HTML' }
    );
  } catch (error) {
    console.error('Broadcast error:', error.message);
    await bot.sendMessage(chatId, `❌ Erreur diffusion : ${error.message}`);
  }
});

bot.onText(/\/pending/, async (msg) => {
  const chatId = msg.chat.id;
  
  if (chatId !== ADMIN_ID) {
    return bot.sendMessage(chatId, '❌ Accès refusé');
  }
  
  await adminShowPending(chatId, null);
});

bot.onText(/\/solprice/, async (msg) => {
  const chatId = msg.chat.id;
  
  try {
    await updatePrices();
    
    let message = `<b>📊 SOLANA (SOL) PRIX TEMPS RÉEL</b>\n\n` +
      `<b>💰 Prix actuel :</b> $${SOL_PRICE.toFixed(4)}\n` +
      `<b>💵 Valeur USDT :</b> 1 USDT = $${USDT_PRICE.toFixed(4)}\n` +
      `<b>📅 Mis à jour :</b> ${new Date().toLocaleTimeString()}\n\n` +
      `<b>📋 CALCUL DES FRAIS :</b>\n` +
      `• 0.001 SOL frais = $${(0.001 * SOL_PRICE).toFixed(4)} (${convertSOLtoUSDT(0.001).toFixed(4)} USDT)\n` +
      `• 0.002 SOL frais = $${(0.002 * SOL_PRICE).toFixed(4)} (${convertSOLtoUSDT(0.002).toFixed(4)} USDT)\n` +
      `• 0.003 SOL frais = $${(0.003 * SOL_PRICE).toFixed(4)} (${convertSOLtoUSDT(0.003).toFixed(4)} USDT)\n` +
      `• 0.005 SOL frais = $${(0.005 * SOL_PRICE).toFixed(4)} (${convertSOLtoUSDT(0.005).toFixed(4)} USDT)\n\n` +
      `<b>💱 TAUX DE CONVERSION :</b>\n` +
      `• 1 SOL = $${SOL_PRICE.toFixed(4)} (${convertSOLtoUSDT(1).toFixed(4)} USDT)\n` +
      `• 0.1 SOL = $${(0.1 * SOL_PRICE).toFixed(4)} (${convertSOLtoUSDT(0.1).toFixed(4)} USDT)\n` +
      `• 0.5 SOL = $${(0.5 * SOL_PRICE).toFixed(4)} (${convertSOLtoUSDT(0.5).toFixed(4)} USDT)`;
    
    await bot.sendMessage(chatId, message, { parse_mode: 'HTML' });
  } catch (error) {
    await bot.sendMessage(chatId, `❌ Erreur mise à jour prix : ${error.message}`);
  }
});

bot.onText(/\/solana_status/, async (msg) => {
  const chatId = msg.chat.id;
  
  if (chatId !== ADMIN_ID) {
    return bot.sendMessage(chatId, '❌ Accès refusé');
  }
  
  try {
    if (!connection || !walletKeypair) {
      return bot.sendMessage(chatId, '❌ Solana non configuré');
    }
    
    const walletAddress = walletKeypair.publicKey;
    const solBalance = await connection.getBalance(walletAddress);
    const solBalanceSOL = solBalance / LAMPORTS_PER_SOL;
    
    let message = `<b>📊 STATUT COMPTE SOLANA</b>\n\n` +
      `<b>📍 Adresse :</b> <code>${walletAddress.toString()}</code>\n` +
      `<b>💰 Solde SOL :</b> ${solBalanceSOL.toFixed(4)} SOL\n` +
      `<b>💵 Valeur USD :</b> $${(solBalanceSOL * SOL_PRICE).toFixed(2)}\n` +
      `<b>📈 Prix SOL :</b> $${SOL_PRICE.toFixed(4)}\n` +
      `<b>🏦 Statut :</b> ✅ <b>ACTIF</b>`;
    
    await bot.sendMessage(chatId, message, { parse_mode: 'HTML' });
  } catch (error) {
    await bot.sendMessage(chatId, `❌ Erreur : ${error.message}`);
  }
});

bot.onText(/\/update_sol_price/, async (msg) => {
  const chatId = msg.chat.id;
  
  if (chatId !== ADMIN_ID) {
    return bot.sendMessage(chatId, '❌ Accès refusé');
  }
  
  try {
    const prices = await updatePrices();
    
    await bot.sendMessage(chatId, 
      `<b>✅ PRIX MIS À JOUR</b>\n\n` +
      `<b>💰 SOL :</b> $${prices.sol.toFixed(4)}\n` +
      `<b>💵 USDT :</b> $${prices.usdt.toFixed(4)}\n\n` +
      `<b>💱 Conversion :</b> 1 SOL = ${convertSOLtoUSDT(1).toFixed(4)} USDT`,
      { parse_mode: 'HTML' }
    );
  } catch (error) {
    console.error('Price update error:', error.message);
    await bot.sendMessage(chatId, `❌ Erreur mise à jour prix : ${error.message}`);
  }
});

// Commandes admin pour gérer les retraits
bot.onText(/\/approve (\d+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const withdrawalId = parseInt(match[1]);
  
  if (chatId !== ADMIN_ID) {
    return bot.sendMessage(chatId, '❌ Accès refusé');
  }
  
  try {
    const withdrawal = await pool.query('SELECT * FROM withdrawals WHERE id = $1', [withdrawalId]);
    
    if (withdrawal.rows.length === 0) {
      return bot.sendMessage(chatId, `❌ Retrait #${withdrawalId} non trouvé`);
    }
    
    if (withdrawal.rows[0].status !== 'pending') {
      return bot.sendMessage(chatId, `❌ Retrait #${withdrawalId} n'est pas en attente (statut: ${withdrawal.rows[0].status})`);
    }
    
    await processAutomaticWithdrawal(withdrawalId);
    
    await bot.sendMessage(chatId, `<b>✅ Retrait #${withdrawalId} approuvé manuellement et en cours de traitement.</b>`, { parse_mode: 'HTML' });
    
  } catch (error) {
    console.error('Approve error:', error.message);
    await bot.sendMessage(chatId, `❌ Erreur : ${error.message}`);
  }
});

bot.onText(/\/reject (\d+) (.+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const withdrawalId = parseInt(match[1]);
  const reason = match[2];
  
  if (chatId !== ADMIN_ID) {
    return bot.sendMessage(chatId, '❌ Accès refusé');
  }
  
  try {
    const withdrawal = await pool.query('SELECT * FROM withdrawals WHERE id = $1', [withdrawalId]);
    
    if (withdrawal.rows.length === 0) {
      return bot.sendMessage(chatId, `❌ Retrait #${withdrawalId} non trouvé`);
    }
    
    await pool.query('UPDATE withdrawals SET status = $1, admin_notes = $2 WHERE id = $3', 
      ['rejected', reason, withdrawalId]);
    
    const user = await getOrCreateUser(withdrawal.rows[0].user_id);
    const newBalance = (parseFloat(user.main_balance) || 0) + parseFloat(withdrawal.rows[0].amount);
    
    await updateUser(withdrawal.rows[0].user_id, {
      main_balance: newBalance,
      withdrawal_status: 'none',
      withdrawal_pending: 0
    });
    
    await addTransaction(withdrawal.rows[0].user_id, 'refund', parseFloat(withdrawal.rows[0].amount), `Retrait #${withdrawalId} rejeté - Remboursé`);
    
    await bot.sendMessage(withdrawal.rows[0].user_id,
      `<b>❌ RETRAIT REJETÉ</b>\n\n` +
      `Votre retrait de ${parseFloat(withdrawal.rows[0].amount)} SOL ($${convertSOLtoUSDT(parseFloat(withdrawal.rows[0].amount)).toFixed(2)}) a été rejeté.\n` +
      `<b>💰 Remboursé :</b> ${parseFloat(withdrawal.rows[0].amount)} SOL ($${convertSOLtoUSDT(parseFloat(withdrawal.rows[0].amount)).toFixed(2)})\n` +
      `<b>💳 Nouveau solde principal :</b> ${newBalance.toFixed(4)} SOL ($${convertSOLtoUSDT(newBalance).toFixed(2)})\n\n` +
      `<b>⚠️ Raison :</b> ${reason}\n` +
      `<b>📞 Contactez le support pour plus d'informations.</b>`,
      { parse_mode: 'HTML' }
    );
    
    await bot.sendMessage(chatId, `<b>✅ Retrait #${withdrawalId} rejeté et utilisateur remboursé.</b>`, { parse_mode: 'HTML' });
    
  } catch (error) {
    console.error('Reject error:', error.message);
    await bot.sendMessage(chatId, `❌ Erreur : ${error.message}`);
  }
});

bot.onText(/\/hold (\d+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const withdrawalId = parseInt(match[1]);
  
  if (chatId !== ADMIN_ID) {
    return bot.sendMessage(chatId, '❌ Accès refusé');
  }
  
  try {
    const withdrawal = await pool.query('SELECT * FROM withdrawals WHERE id = $1', [withdrawalId]);
    
    if (withdrawal.rows.length === 0) {
      return bot.sendMessage(chatId, `❌ Retrait #${withdrawalId} non trouvé`);
    }
    
    await pool.query('UPDATE withdrawals SET status = $1 WHERE id = $2', ['on_hold', withdrawalId]);
    
    await bot.sendMessage(withdrawal.rows[0].user_id,
      `<b>⏸️ RETRAIT MIS EN ATTENTE</b>\n\n` +
      `Votre retrait de ${parseFloat(withdrawal.rows[0].amount)} SOL ($${convertSOLtoUSDT(parseFloat(withdrawal.rows[0].amount)).toFixed(2)}) a été mis en attente.\n\n` +
      `<b>📞 Contactez le support pour plus d'informations.</b>`,
      { parse_mode: 'HTML' }
    );
    
    await bot.sendMessage(chatId, `<b>✅ Retrait #${withdrawalId} mis en attente.</b>`, { parse_mode: 'HTML' });
    
  } catch (error) {
    console.error('Hold error:', error.message);
    await bot.sendMessage(chatId, `❌ Erreur : ${error.message}`);
  }
});

// Commandes admin pour gérer les soldes
bot.onText(/\/setbalance (\d+) ([0-9.]+) (\w+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = parseInt(match[1]);
  const amount = parseFloat(match[2]);
  const accountType = match[3].toLowerCase();
  
  if (chatId !== ADMIN_ID) {
    return bot.sendMessage(chatId, '❌ Accès refusé');
  }
  
  if (isNaN(amount) || amount < 0) {
    return bot.sendMessage(chatId, '❌ Montant invalide');
  }
  
  try {
    const user = await getUser(userId);
    
    if (!user) {
      return bot.sendMessage(chatId, `❌ Utilisateur ${userId} non trouvé`);
    }
    
    let updates = {};
    let description = '';
    
    switch(accountType) {
      case 'main':
        updates = { main_balance: amount };
        description = `Solde principal défini à ${amount} SOL par admin`;
        break;
      case 'trading':
        updates = { trading_balance: amount };
        description = `Solde trading défini à ${amount} SOL par admin`;
        break;
      case 'referral':
        updates = { referral_balance: amount };
        description = `Solde parrainage défini à ${amount} SOL par admin`;
        break;
      case 'all':
        updates = { 
          main_balance: amount,
          trading_balance: amount,
          referral_balance: amount
        };
        description = `Tous les soldes définis à ${amount} SOL par admin`;
        break;
      default:
        return bot.sendMessage(chatId, '❌ Type de compte invalide. Utilisez: main, trading, referral, all');
    }
    
    await updateUser(userId, updates);
    
    await addTransaction(userId, 'admin_adjustment', amount - (parseFloat(user[`${accountType}_balance`]) || 0), description);
    
    await bot.sendMessage(chatId,
      `<b>✅ SOLDE MODIFIÉ</b>\n\n` +
      `<b>👤 Utilisateur:</b> ${userId}\n` +
      `<b>💰 Montant:</b> ${amount} SOL\n` +
      `<b>📊 Compte:</b> ${accountType}\n` +
      `<b>📝 Description:</b> ${description}`,
      { parse_mode: 'HTML' }
    );
    
    try {
      await bot.sendMessage(userId,
        `<b>⚡ MODIFICATION DE SOLDE</b>\n\n` +
        `Votre solde ${accountType} a été modifié par l'administrateur.\n` +
        `<b>💰 Nouveau solde :</b> ${amount} SOL ($${convertSOLtoUSDT(amount).toFixed(2)})\n` +
        `<b>📝 Raison :</b> ${description}`,
        { parse_mode: 'HTML' }
      );
    } catch (notifyError) {
      console.error('Notification error:', notifyError.message);
    }
    
  } catch (error) {
    console.error('Setbalance error:', error.message);
    await bot.sendMessage(chatId, `❌ Erreur : ${error.message}`);
  }
});

bot.onText(/\/addbonus (\d+) ([0-9.]+) (.+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = parseInt(match[1]);
  const amount = parseFloat(match[2]);
  const reason = match[3];
  
  if (chatId !== ADMIN_ID) {
    return bot.sendMessage(chatId, '❌ Accès refusé');
  }
  
  if (isNaN(amount) || amount <= 0) {
    return bot.sendMessage(chatId, '❌ Montant invalide');
  }
  
  try {
    const user = await getUser(userId);
    
    if (!user) {
      return bot.sendMessage(chatId, `❌ Utilisateur ${userId} non trouvé`);
    }
    
    const newMainBalance = (parseFloat(user.main_balance) || 0) + amount;
    
    await updateUser(userId, {
      main_balance: newMainBalance,
      deposited: (parseFloat(user.deposited) || 0) + amount
    });
    
    await addTransaction(userId, 'bonus', amount, `Bonus admin: ${reason}`);
    
    await bot.sendMessage(chatId,
      `<b>✅ BONUS AJOUTÉ</b>\n\n` +
      `<b>👤 Utilisateur:</b> ${userId}\n` +
      `<b>💰 Montant:</b> ${amount} SOL ($${convertSOLtoUSDT(amount).toFixed(2)})\n` +
      `<b>📝 Raison:</b> ${reason}\n` +
      `<b>🏦 Nouveau solde principal:</b> ${newMainBalance.toFixed(4)} SOL`,
      { parse_mode: 'HTML' }
    );
    
    try {
      await bot.sendMessage(userId,
        `<b>🎁 BONUS RECU !</b>\n\n` +
        `Vous avez reçu un bonus de l'administrateur !\n` +
        `<b>💰 Montant :</b> ${amount} SOL ($${convertSOLtoUSDT(amount).toFixed(2)})\n` +
        `<b>📝 Raison :</b> ${reason}\n` +
        `<b>🏦 Nouveau solde principal :</b> ${newMainBalance.toFixed(4)} SOL ($${convertSOLtoUSDT(newMainBalance).toFixed(2)})`,
        { parse_mode: 'HTML' }
      );
    } catch (notifyError) {
      console.error('Notification error:', notifyError.message);
    }
    
  } catch (error) {
    console.error('Addbonus error:', error.message);
    await bot.sendMessage(chatId, `❌ Erreur : ${error.message}`);
  }
});

bot.onText(/\/resetplan (\d+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = parseInt(match[1]);
  
  if (chatId !== ADMIN_ID) {
    return bot.sendMessage(chatId, '❌ Accès refusé');
  }
  
  try {
    const user = await getUser(userId);
    
    if (!user) {
      return bot.sendMessage(chatId, `❌ Utilisateur ${userId} non trouvé`);
    }
    
    // Désactiver tous les plans
    await pool.query('UPDATE user_plans SET is_active = FALSE WHERE user_id = $1', [userId]);
    
    await updateUser(userId, {
      free_plan_activated: false,
      free_plan_expiry: 0,
      free_plan_requirements_met: false,
      last_claim: 0
    });
    
    await addTransaction(userId, 'plan_reset', 0, 'Tous les plans réinitialisés par admin');
    
    await bot.sendMessage(chatId,
      `<b>✅ PLANS RÉINITIALISÉS</b>\n\n` +
      `<b>👤 Utilisateur:</b> ${userId}\n` +
      `<b>🔄 Nouveau statut:</b> Aucun plan actif\n` +
      `<b>📝 Toutes les données de plan ont été réinitialisées.</b>`,
      { parse_mode: 'HTML' }
    );
    
    try {
      await bot.sendMessage(userId,
        `<b>🔄 PLANS RÉINITIALISÉS</b>\n\n` +
        `Vos plans d'investissement ont été réinitialisés par l'administrateur.\n` +
        `<b>🔄 Nouveau statut :</b> Aucun plan actif\n\n` +
        `<b>💡 Vous pouvez maintenant activer un nouveau plan.</b>`,
        { parse_mode: 'HTML' }
      );
    } catch (notifyError) {
      console.error('Notification error:', notifyError.message);
    }
    
  } catch (error) {
    console.error('Resetplan error:', error.message);
    await bot.sendMessage(chatId, `❌ Erreur : ${error.message}`);
  }
});

bot.onText(/\/removeuser (\d+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = parseInt(match[1]);
  
  if (chatId !== ADMIN_ID) {
    return bot.sendMessage(chatId, '❌ Accès refusé');
  }
  
  try {
    const user = await getUser(userId);
    
    if (!user) {
      return bot.sendMessage(chatId, `❌ Utilisateur ${userId} non trouvé`);
    }
    
    await pool.query('DELETE FROM users WHERE user_id = $1', [userId]);
    await pool.query('DELETE FROM withdrawals WHERE user_id = $1', [userId]);
    await pool.query('DELETE FROM transactions WHERE user_id = $1', [userId]);
    await pool.query('DELETE FROM payments WHERE user_id = $1', [userId]);
    await pool.query('DELETE FROM referral_earnings WHERE referrer_id = $1 OR referral_id = $1', [userId]);
    await pool.query('DELETE FROM valid_referrals WHERE referrer_id = $1 OR referral_id = $1', [userId]);
    await pool.query('DELETE FROM user_plans WHERE user_id = $1', [userId]);
    
    await bot.sendMessage(chatId,
      `<b>✅ UTILISATEUR SUPPRIMÉ</b>\n\n` +
      `<b>👤 Utilisateur:</b> ${userId}\n` +
      `<b>📋 Nom:</b> ${user.username || 'N/A'}\n` +
      `<b>💰 Solde:</b> ${getTotalBalance(user).toFixed(4)} SOL\n\n` +
      `<b>⚠️ Toutes les données ont été supprimées.</b>`,
      { parse_mode: 'HTML' }
    );
    
  } catch (error) {
    console.error('Removeuser error:', error.message);
    await bot.sendMessage(chatId, `❌ Erreur : ${error.message}`);
  }
});

bot.onText(/\/listusers(?:\s+(\d+))?/, async (msg, match) => {
  const chatId = msg.chat.id;
  const page = parseInt(match[1]) || 1;
  const limit = 20;
  const offset = (page - 1) * limit;
  
  if (chatId !== ADMIN_ID) {
    return bot.sendMessage(chatId, '❌ Accès refusé');
  }
  
  try {
    const users = await pool.query(
      `SELECT user_id, username, main_balance, trading_balance, referral_balance, referrals, created_at FROM users ORDER BY user_id DESC LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    
    const totalUsersResult = await pool.query('SELECT COUNT(*) as count FROM users');
    const totalUsers = parseInt(totalUsersResult.rows[0].count) || 0;
    const totalPages = Math.ceil(totalUsers / limit);
    
    let message = `<b>👥 LISTE DES UTILISATEURS</b>\n\n`;
    message += `<b>📊 Page ${page}/${totalPages} (${totalUsers} utilisateurs)</b>\n\n`;
    
    if (users.rows.length === 0) {
      message += `Aucun utilisateur trouvé.`;
    } else {
      users.rows.forEach((user, index) => {
        const totalBalance = getTotalBalance(user);
        const num = offset + index + 1;
        message += `${num}. <b>ID:</b> ${user.user_id}\n`;
        message += `   👤 ${user.username || 'Anonyme'}\n`;
        message += `   💰 ${totalBalance.toFixed(4)} SOL\n`;
        message += `   📊 ${user.referrals || 0} parrainages\n`;
        message += `   📅 ${new Date(user.created_at).toLocaleDateString()}\n`;
        message += `   ⚡ <code>/user ${user.user_id}</code>\n`;
        message += `─────────────────────\n`;
      });
    }
    
    const buttons = [];
    
    if (page > 1) {
      buttons.push({ text: '◀️ Page précédente', callback_data: `admin_listusers_${page - 1}` });
    }
    
    if (page < totalPages) {
      buttons.push({ text: 'Page suivante ▶️', callback_data: `admin_listusers_${page + 1}` });
    }
    
    const inlineKeyboard = buttons.length > 0 ? [buttons] : [];
    inlineKeyboard.push([{ text: '◀️ RETOUR ADMIN', callback_data: 'admin_panel' }]);
    
    await bot.sendMessage(chatId, message, {
      reply_markup: { inline_keyboard: inlineKeyboard },
      parse_mode: 'HTML'
    });
    
  } catch (error) {
    console.error('Listusers error:', error.message);
    await bot.sendMessage(chatId, `❌ Erreur : ${error.message}`);
  }
});

bot.onText(/\/searchuser (.+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const query = match[1];
  
  if (chatId !== ADMIN_ID) {
    return bot.sendMessage(chatId, '❌ Accès refusé');
  }
  
  try {
    const users = await pool.query(
      `SELECT user_id, username, main_balance, trading_balance, referral_balance, referrals, wallet, created_at FROM users WHERE user_id = $1 OR username LIKE $2 OR wallet LIKE $3 ORDER BY user_id DESC LIMIT 10`,
      [parseInt(query) || 0, `%${query}%`, `%${query}%`]
    );
    
    let message = `<b>🔍 RÉSULTATS DE RECHERCHE : "${query}"</b>\n\n`;
    
    if (users.rows.length === 0) {
      message += `Aucun utilisateur trouvé.`;
    } else {
      message += `<b>📊 ${users.rows.length} résultat(s) trouvé(s)</b>\n\n`;
      
      users.rows.forEach((user, index) => {
        const totalBalance = getTotalBalance(user);
        message += `${index + 1}. <b>ID:</b> ${user.user_id}\n`;
        message += `   👤 ${user.username || 'Anonyme'}\n`;
        message += `   💰 ${totalBalance.toFixed(4)} SOL\n`;
        message += `   📊 ${user.referrals || 0} parrainages\n`;
        message += `   🏦 ${user.wallet ? user.wallet.substring(0, 20) + '...' : 'Non configuré'}\n`;
        message += `   📅 ${new Date(user.created_at).toLocaleDateString()}\n`;
        message += `   ⚡ <code>/user ${user.user_id}</code>\n`;
        message += `─────────────────────\n`;
      });
    }
    
    const buttons = [[{ text: '◀️ RETOUR ADMIN', callback_data: 'admin_panel' }]];
    
    await bot.sendMessage(chatId, message, {
      reply_markup: { inline_keyboard: buttons },
      parse_mode: 'HTML'
    });
    
  } catch (error) {
    console.error('Searchuser error:', error.message);
    await bot.sendMessage(chatId, `❌ Erreur : ${error.message}`);
  }
});

async function exportData(chatId) {
  try {
    if (chatId !== ADMIN_ID) {
      return bot.sendMessage(chatId, '❌ Accès refusé');
    }
    
    await bot.sendMessage(chatId, '<b>📊 EXPORTATION DES DONNÉES</b>\n\nL\'exportation est en cours... Cela peut prendre quelques secondes.', { parse_mode: 'HTML' });
    
    const users = await pool.query('SELECT * FROM users ORDER BY user_id');
    const withdrawals = await pool.query('SELECT * FROM withdrawals ORDER BY id');
    const transactions = await pool.query('SELECT * FROM transactions ORDER BY id');
    const payments = await pool.query('SELECT * FROM payments ORDER BY id');
    const userPlans = await pool.query('SELECT * FROM user_plans ORDER BY id');
    
    const summary = `<b>📊 RÉSUMÉ DES DONNÉES EXPORTÉES</b>\n\n` +
      `<b>👥 Utilisateurs :</b> ${users.rows.length}\n` +
      `<b>🏦 Retraits :</b> ${withdrawals.rows.length}\n` +
      `<b>📈 Transactions :</b> ${transactions.rows.length}\n` +
      `<b>💳 Paiements :</b> ${payments.rows.length}\n` +
      `<b>📋 Plans utilisateurs :</b> ${userPlans.rows.length}\n` +
      `<b>💰 Total déposé :</b> ${users.rows.reduce((sum, u) => sum + (parseFloat(u.deposited) || 0), 0).toFixed(4)} SOL\n` +
      `<b>💸 Total retiré :</b> ${withdrawals.rows.filter(w => w.status === 'approved').reduce((sum, w) => sum + (parseFloat(w.amount) || 0), 0).toFixed(4)} SOL\n` +
      `<b>📅 Date d'export :</b> ${new Date().toLocaleString()}`;
    
    await bot.sendMessage(chatId, summary, { parse_mode: 'HTML' });
    
    const sampleUsers = users.rows.slice(0, 5);
    let sampleMessage = `<b>👥 ÉCHANTILLON UTILISATEURS (5/${users.rows.length})</b>\n\n`;
    
    sampleUsers.forEach(user => {
      sampleMessage += `ID: ${user.user_id} | ${user.username || 'Anonyme'} | Solde: ${getTotalBalance(user).toFixed(4)} SOL | Parrainages: ${user.referrals || 0}\n`;
    });
    
    await bot.sendMessage(chatId, sampleMessage, { parse_mode: 'HTML' });
    
    await bot.sendMessage(chatId,
      `<b>💾 DONNÉES COMPLÈTES</b>\n\n` +
      `Les données complètes sont stockées dans la base de données PostgreSQL.\n` +
      `<b>📁 Base de données :</b> ${process.env.DATABASE_URL ? 'Connectée' : 'Non connectée'}\n\n` +
      `<b>🔧 Pour accéder aux données :</b>\n` +
      `1. Connectez-vous au serveur PostgreSQL\n` +
      `2. Utilisez pgAdmin ou psql\n` +
      `3. Explorez les tables\n\n` +
      `<b>📊 Tables disponibles :</b>\n` +
      `• users - Tous les utilisateurs\n` +
      `• withdrawals - Tous les retraits\n` +
      `• transactions - Toutes les transactions\n` +
      `• payments - Tous les paiements\n` +
      `• referral_earnings - Tous les gains de parrainage\n` +
      `• valid_referrals - Tous les parrainages valides\n` +
      `• user_plans - Tous les plans utilisateurs`,
      { parse_mode: 'HTML' }
    );
    
  } catch (error) {
    console.error('Export data error:', error.message);
    await bot.sendMessage(chatId, `❌ Erreur lors de l'exportation : ${error.message}`);
  }
}

// Webhook NowPayments
app.post('/nowpayments-webhook', express.json(), async (req, res) => {
  try {
    console.log('📨 Webhook NowPayments reçu:', JSON.stringify(req.body, null, 2));
    
    const payment = req.body;
    const { invoice_id, payment_status, pay_amount, order_id } = payment;
    
    if (!invoice_id || !payment_status) {
      console.log('❌ Webhook invalide - champs manquants');
      return res.status(400).json({ error: 'Champs manquants' });
    }
    
    const paymentRecord = await pool.query('SELECT * FROM payments WHERE invoice_id = $1 OR order_id = $2', 
      [invoice_id, order_id]);
    
    if (paymentRecord.rows.length === 0) {
      console.log(`❌ Paiement non trouvé pour invoice_id: ${invoice_id}`);
      return res.status(404).json({ error: 'Paiement non trouvé' });
    }
    
    const paymentData = paymentRecord.rows[0];
    
    if (paymentData.status === 'confirmed' || paymentData.status === 'finished') {
      console.log(`ℹ️ Paiement ${paymentData.id} déjà traité (statut: ${paymentData.status})`);
      return res.status(200).json({ status: 'already_processed' });
    }
    
    if (payment_status === 'confirmed' || payment_status === 'finished') {
      console.log(`✅ Paiement ${paymentData.id} confirmé, activation du plan...`);
      
      await pool.query('UPDATE payments SET status = $1 WHERE id = $2', ['confirmed', paymentData.id]);
      
      const user = await getUser(paymentData.user_id);
      if (!user) {
        console.error(`❌ Utilisateur ${paymentData.user_id} non trouvé`);
        return res.status(404).json({ error: 'Utilisateur non trouvé' });
      }
      
      const amountSOL = parseFloat(paymentData.amount);
      const planKey = paymentData.plan;
      const plan = PLANS[planKey];
      
      // Désactiver le plan gratuit si présent
      if (user.free_plan_activated) {
        await updateUser(paymentData.user_id, {
          free_plan_activated: false,
          free_plan_expiry: 0,
          free_plan_requirements_met: false
        });
        
        await pool.query('UPDATE user_plans SET is_active = FALSE WHERE user_id = $1 AND plan_key = $2', 
          [paymentData.user_id, 'free']);
      }
      
      // Activer le nouveau plan
      const expiryDate = new Date();
      expiryDate.setDate(expiryDate.getDate() + 30); // 30 jours
      
      await pool.query(
        `INSERT INTO user_plans (user_id, plan_key, plan_name, price, daily_earning, expires_at) 
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [paymentData.user_id, planKey, plan.name, plan.price, plan.daily, expiryDate]
      );
      
      await updateUser(paymentData.user_id, {
        deposited: (parseFloat(user.deposited) || 0) + amountSOL,
        total_deposited_usdt: (parseFloat(user.total_deposited_usdt) || 0) + parseFloat(paymentData.amount_usdt || 0),
        last_claim: 0
      });
      
      await addTransaction(
        paymentData.user_id, 
        'plan_activation', 
        amountSOL, 
        `Achat plan ${plan.name} - Invoice: ${invoice_id}`
      );
      
      console.log(`✅ Plan ${plan.name} activé pour utilisateur ${paymentData.user_id}`);
      
      try {
        await bot.sendMessage(paymentData.user_id,
          `<b>✅ PLAN ACTIVÉ AVEC SUCCÈS !</b>\n\n` +
          `Votre achat a été confirmé et votre plan est maintenant actif.\n` +
          `<b>🎯 Plan :</b> ${plan.name}\n` +
          `<b>💰 Investissement :</b> ${amountSOL.toFixed(4)} SOL\n` +
          `<b>📈 Gains quotidiens :</b> ${plan.daily} SOL ($${convertSOLtoUSDT(plan.daily).toFixed(2)})\n` +
          `<b>⏰ Durée :</b> ${plan.duration}\n\n` +
          `<b>🤖 Vous pouvez maintenant :</b>\n` +
          `• Commencer à trader depuis le menu Trading\n` +
          `• Générer des profits quotidiens\n` +
          `• Retirer vos gains quand vous voulez !\n\n` +
          `<b>📋 Invoice ID :</b> ${invoice_id}`,
          { parse_mode: 'HTML' }
        );
      } catch (error) {
        console.error('❌ Erreur notification utilisateur:', error.message);
      }
      
      await notifyAdmin(
        `<b>💰 PLAN ACTIVÉ</b>\n\n` +
        `<b>👤 Utilisateur :</b> ${paymentData.user_id}\n` +
        `<b>🎯 Plan :</b> ${plan.name}\n` +
        `<b>💵 Montant :</b> ${amountSOL.toFixed(4)} SOL ($${(amountSOL * SOL_PRICE).toFixed(2)})\n` +
        `<b>📋 Invoice ID :</b> ${invoice_id}\n` +
        `<b>⏰ Date :</b> ${new Date().toLocaleString()}`
      );
      
      // === BONUS DE PARRAINAGE CORRIGÉ - TRANSFERT AUTOMATIQUE ===
      if (user.referrer) {
        const bonus = amountSOL * 0.10;
        console.log(`🎁 Bonus parrainage de ${bonus.toFixed(4)} SOL pour le parrain ${user.referrer}`);
        
        // Récupérer le parrain
        const referrer = await getUser(user.referrer);
        if (referrer) {
          // 1. Transférer DIRECTEMENT vers le compte principal (pas referral_balance)
          const newMainBalance = (parseFloat(referrer.main_balance) || 0) + bonus;
          const newReferralEarnings = (parseFloat(referrer.referral_earnings_total) || 0) + bonus;
          
          // 2. Mettre à jour le parrain
          await updateUser(user.referrer, {
            main_balance: newMainBalance, // Bonus va DIRECTEMENT sur main_balance
            referral_earnings_total: newReferralEarnings
          });
          
          // 3. Enregistrer la transaction de bonus
          await pool.query(
            `INSERT INTO referral_earnings (referrer_id, referral_id, level, amount, amount_usdt, description) 
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              user.referrer, 
              paymentData.user_id, 
              1, 
              bonus, 
              convertSOLtoUSDT(bonus), 
              `Bonus parrainage - Achat plan ${plan.name} de ${amountSOL} SOL`
            ]
          );
          
          // 4. Transaction pour le parrain
          await addTransaction(
            user.referrer,
            'referral_earning',
            bonus,
            `Bonus parrainage - ${plan.name} acheté par ${paymentData.user_id}`
          );
          
          // 5. Marquer comme parrainage valide
          await markReferralAsValid(user.referrer, paymentData.user_id, planKey);
          
          // 6. Notification CORRIGÉE au parrain
          try {
            await bot.sendMessage(user.referrer, 
              `<b>💰 BONUS DE PARRAINAGE AUTOMATIQUE !</b>\n\n` +
              `🎯 Votre filleul a acheté le plan <b>${plan.name}</b>\n` +
              `👤 ID Filleul : ${paymentData.user_id}\n` +
              `💵 Montant achat : ${amountSOL.toFixed(4)} SOL\n` +
              `🎁 <b>Votre bonus (10%) :</b> ${bonus.toFixed(4)} SOL ($${convertSOLtoUSDT(bonus).toFixed(2)})\n\n` +
              `✅ <b>BONUS AUTOMATIQUEMENT TRANSFÉRÉ À VOTRE COMPTE PRINCIPAL !</b>\n` +
              `🏦 <b>Nouveau solde principal :</b> ${newMainBalance.toFixed(4)} SOL ($${convertSOLtoUSDT(newMainBalance).toFixed(2)})\n` +
              `📊 <b>Total gains parrainage :</b> ${newReferralEarnings.toFixed(4)} SOL`,
              { parse_mode: 'HTML' }
            );
          } catch (refError) {
            console.error('❌ Erreur notification parrain:', refError.message);
          }
          
          console.log(`✅ Bonus parrainage de ${bonus.toFixed(4)} SOL transféré au compte principal du parrain ${user.referrer}`);
        }
      }
      // ========================================================
      
    } else if (payment_status === 'failed' || payment_status === 'expired') {
      console.log(`❌ Paiement ${paymentData.id} échoué : ${payment_status}`);
      await pool.query('UPDATE payments SET status = $1 WHERE id = $2', [payment_status, paymentData.id]);
    } else {
      console.log(`ℹ️ Paiement ${paymentData.id} statut intermédiaire : ${payment_status}`);
      await pool.query('UPDATE payments SET status = $1 WHERE id = $2', [payment_status, paymentData.id]);
    }
    
    res.status(200).json({ 
      status: 'ok', 
      message: 'Webhook traité avec succès',
      payment_id: paymentData.id,
      user_id: paymentData.user_id,
      plan: paymentData.plan,
      new_status: payment_status
    });
    
  } catch (error) {
    console.error('❌ Erreur webhook NowPayments:', error.message, error.stack);
    res.status(500).json({ 
      error: 'Erreur interne',
      message: error.message 
    });
  }
});


// Route pour maintenir l'instance active
app.get('/', (req, res) => {
  res.status(200).json({ 
    status: 'COVESTING Trading Bot', 
    version: '3.0.0',
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  });
});

// Lancement du bot
const PORT = process.env.PORT || 8000;
app.listen(PORT, async () => {
  console.log(`🚀 **COVESTING TRADING BOT LANCÉ**`);
  console.log(`✅ Port : ${PORT}`);
  console.log(`✅ PostgreSQL : ✅ Connecté`);
  console.log(`✅ Token : ${process.env.TELEGRAM_TOKEN ? 'Configuré' : '❌ Manquant'}`);
  console.log(`✅ Admin : ${ADMIN_ID || '❌ Non configuré'}`);
  console.log(`✅ NowPayments : ${NOWPAYMENTS_API_KEY ? '✅ Configuré' : '❌ Non configuré'}`);
  console.log(`✅ Webhook : ${WEBHOOK_DOMAIN ? '✅ Configuré' : '❌ Non configuré'}`);
  console.log(`✅ Solana : ${connection ? '✅ Configuré' : '❌ Non configuré'}`);
  console.log(`✅ Système d'achat direct : ✅ Activé`);
  console.log(`✅ Plans : ${Object.keys(PLANS).length} disponibles`);
  console.log(`✅ Retraits : ${WITHDRAWALS_ENABLED ? '✅ Activés' : '❌ Désactivés'}`);
  console.log(`✅ Support : @${SUPPORT_USERNAME}`);
  console.log(`✅ Communauté : ${COMMUNITY_LINK}`);
  console.log(`✅ Mises à jour prix : ✅ Activées (SOL/USDT)`);
  console.log(`✅ Dépôts minimum : $${MIN_DEPOSIT_USD} USD`);
  console.log(`✅ Parrainages requis : 3 (au lieu de 5)`);
  console.log(`✅ Plans multiples : ✅ Activés`);
  console.log(`✅ Notifications : ✅ Activées`);
  console.log(`✅ Format HTML : ✅ Activé`);
  
  await updatePrices();
  
  console.log(`🤖 **Prêt à générer des profits avec COVESTING !**`);
  
  // Lancer les notifications après 1 minute
  setTimeout(() => {
    sendMotivationalNotifications();
  }, 60 * 1000);
});

bot.getMe().then((me) => {
  console.log(`✅ Bot connecté : @${me.username} (${me.id})`);
  BOT_USERNAME = me.username;
}).catch((error) => {
  console.error('❌ Erreur connexion Telegram :', error.message);
});
