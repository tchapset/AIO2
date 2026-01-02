// database-manager.js
require('dotenv').config();
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

// Configuration PostgreSQL
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: false
  }
});

// Fonction pour lire une saisie utilisateur (alternative à readline-sync)
function askQuestion(question) {
  const readline = require('readline');
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

async function createCompleteDatabase() {
  const client = await pool.connect();
  
  try {
    console.log('🚀 Création complète de la base de données...\n');
    
    await client.query('BEGIN');
    
    // 1. Table USERS - VERSION COMPLÈTE
    console.log('📋 1. Création table "users"...');
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        user_id BIGINT PRIMARY KEY,
        username TEXT,
        first_name TEXT,
        last_name TEXT,
        plan TEXT DEFAULT NULL,
        plans TEXT[] DEFAULT '{}',
        main_balance NUMERIC DEFAULT 0,
        trading_balance NUMERIC DEFAULT 0,
        referral_balance NUMERIC DEFAULT 0,
        referral_earnings NUMERIC DEFAULT 0,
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
        notification_settings JSONB DEFAULT '{"investment_reminders": true, "trading_updates": true, "plan_expiry": true, "referral_updates": true}',
        last_notification_sent TIMESTAMP DEFAULT NULL,
        last_investment_notification TIMESTAMP DEFAULT NULL,
        state TEXT DEFAULT 'idle',
        state_data JSONB DEFAULT '{}',
        total_trading_earnings NUMERIC DEFAULT 0,
        total_referral_earnings NUMERIC DEFAULT 0,
        lifetime_referral_earnings NUMERIC DEFAULT 0,
        lifetime_trading_earnings NUMERIC DEFAULT 0,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('   ✅ Table "users" créée');
    
    // 2. Table WITHDRAWALS
    console.log('\n📋 2. Création table "withdrawals"...');
    await client.query(`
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
    console.log('   ✅ Table "withdrawals" créée');
    
    // 3. Table TRANSACTIONS
    console.log('\n📋 3. Création table "transactions"...');
    await client.query(`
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
    console.log('   ✅ Table "transactions" créée');
    
    // 4. Table PAYMENTS
    console.log('\n📋 4. Création table "payments"...');
    await client.query(`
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
    console.log('   ✅ Table "payments" créée');
    
    // 5. Table REFERRAL_EARNINGS
    console.log('\n📋 5. Création table "referral_earnings"...');
    await client.query(`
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
    console.log('   ✅ Table "referral_earnings" créée');
    
    // 6. Table FEE_LOGS
    console.log('\n📋 6. Création table "fee_logs"...');
    await client.query(`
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
    console.log('   ✅ Table "fee_logs" créée');
    
    // 7. Table VALID_REFERRALS
    console.log('\n📋 7. Création table "valid_referrals"...');
    await client.query(`
      CREATE TABLE IF NOT EXISTS valid_referrals (
        id SERIAL PRIMARY KEY,
        referrer_id BIGINT,
        referral_id BIGINT,
        referral_plan TEXT,
        activated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('   ✅ Table "valid_referrals" créée');
    
    // 8. Table DEPOSITS
    console.log('\n📋 8. Création table "deposits"...');
    await client.query(`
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
    console.log('   ✅ Table "deposits" créée');
    
    // 9. Table USER_STATES
    console.log('\n📋 9. Création table "user_states"...');
    await client.query(`
      CREATE TABLE IF NOT EXISTS user_states (
        user_id BIGINT PRIMARY KEY,
        state TEXT DEFAULT 'idle',
        data JSONB DEFAULT '{}',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('   ✅ Table "user_states" créée');
    
    // 10. Création des INDEX
    console.log('\n🔗 10. Création des index...');
    
    const indexes = [
      // Index pour la table users
      'CREATE INDEX IF NOT EXISTS idx_users_wallet ON users(wallet)',
      'CREATE INDEX IF NOT EXISTS idx_users_referral_code ON users(referral_code)',
      'CREATE INDEX IF NOT EXISTS idx_users_referrer ON users(referrer)',
      'CREATE INDEX IF NOT EXISTS idx_users_state ON users(state)',
      'CREATE INDEX IF NOT EXISTS idx_users_plan ON users(plan)',
      'CREATE INDEX IF NOT EXISTS idx_users_created_at ON users(created_at)',
      
      // Index pour la table withdrawals
      'CREATE INDEX IF NOT EXISTS idx_withdrawals_user_id ON withdrawals(user_id)',
      'CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals(status)',
      'CREATE INDEX IF NOT EXISTS idx_withdrawals_created_at ON withdrawals(created_at)',
      
      // Index pour la table transactions
      'CREATE INDEX IF NOT EXISTS idx_transactions_user_id ON transactions(user_id)',
      'CREATE INDEX IF NOT EXISTS idx_transactions_type ON transactions(type)',
      'CREATE INDEX IF NOT EXISTS idx_transactions_created_at ON transactions(created_at)',
      
      // Index pour la table payments
      'CREATE INDEX IF NOT EXISTS idx_payments_user_id ON payments(user_id)',
      'CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status)',
      'CREATE INDEX IF NOT EXISTS idx_payments_plan ON payments(plan)',
      'CREATE INDEX IF NOT EXISTS idx_payments_created_at ON payments(created_at)',
      
      // Index pour la table referral_earnings
      'CREATE INDEX IF NOT EXISTS idx_referral_earnings_referrer_id ON referral_earnings(referrer_id)',
      'CREATE INDEX IF NOT EXISTS idx_referral_earnings_referral_id ON referral_earnings(referral_id)',
      
      // Index pour la table valid_referrals
      'CREATE INDEX IF NOT EXISTS idx_valid_referrals_referrer_id ON valid_referrals(referrer_id)',
      'CREATE INDEX IF NOT EXISTS idx_valid_referrals_referral_id ON valid_referrals(referral_id)'
    ];
    
    let indexCount = 0;
    for (const indexSql of indexes) {
      try {
        await client.query(indexSql);
        indexCount++;
      } catch (error) {
        // Ignorer les erreurs "index existe déjà"
      }
    }
    console.log(`   ✅ ${indexCount} index créés/vérifiés`);
    
    await client.query('COMMIT');
    
    console.log('\n' + '='.repeat(50));
    console.log('🎉 BASE DE DONNÉES CRÉÉE AVEC SUCCÈS !');
    console.log('='.repeat(50));
    console.log('\n📊 9 tables ont été créées :');
    console.log('   1. users (utilisateurs)');
    console.log('   2. withdrawals (retraits)');
    console.log('   3. transactions (transactions)');
    console.log('   4. payments (paiements)');
    console.log('   5. referral_earnings (gains parrainage)');
    console.log('   6. fee_logs (logs de frais)');
    console.log('   7. valid_referrals (parrainages valides)');
    console.log('   8. deposits (dépôts)');
    console.log('   9. user_states (états utilisateurs)');
    console.log('\n✅ Votre bot est prêt à fonctionner !');
    
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('\n❌ ERREUR lors de la création :', error.message);
    throw error;
  } finally {
    client.release();
  }
}

// Fonction pour vérifier l'état actuel
async function checkCurrentState() {
  try {
    console.log('🔍 Vérification de l\'état actuel...\n');
    
    const tables = [
      'users', 'withdrawals', 'transactions', 'payments',
      'referral_earnings', 'fee_logs', 'valid_referrals',
      'deposits', 'user_states'
    ];
    
    let existingTables = 0;
    
    for (const table of tables) {
      try {
        const result = await pool.query(`
          SELECT EXISTS (
            SELECT FROM information_schema.tables 
            WHERE table_name = $1 
            AND table_schema = 'public'
          )
        `, [table]);
        
        if (result.rows[0].exists) {
          console.log(`   ✅ Table "${table}" existe`);
          existingTables++;
          
          // Compter les lignes
          try {
            const countResult = await pool.query(`SELECT COUNT(*) as count FROM ${table}`);
            console.log(`      📊 Lignes: ${countResult.rows[0].count}`);
            
            // Afficher les colonnes
            const columnsResult = await pool.query(`
              SELECT column_name, data_type 
              FROM information_schema.columns 
              WHERE table_name = $1 
              ORDER BY ordinal_position
            `, [table]);
            
            console.log(`      📋 Colonnes: ${columnsResult.rows.length}`);
          } catch (countError) {
            console.log(`      ⚠️ Impossible d'obtenir les détails`);
          }
        } else {
          console.log(`   ❌ Table "${table}" n'existe pas`);
        }
      } catch (error) {
        console.log(`   ⚠️ Erreur vérification table "${table}"`);
      }
    }
    
    console.log(`\n📈 Résumé : ${existingTables} tables existent sur ${tables.length}`);
    
    return existingTables;
    
  } catch (error) {
    console.error('Erreur vérification état:', error.message);
    return 0;
  }
}

// Fonction pour supprimer toutes les tables
async function deleteAllTables() {
  const confirmation = await askQuestion('\n⚠️  ATTENTION: Cela va supprimer TOUTES les données !\nÊtes-vous sûr ? (tapez "OUI" pour confirmer): ');
  
  if (confirmation !== 'OUI') {
    console.log('❌ Suppression annulée.');
    return false;
  }
  
  const client = await pool.connect();
  
  try {
    console.log('🗑️  Suppression des tables...');
    await client.query('BEGIN');
    
    const tablesToDrop = [
      'user_states', 'deposits', 'valid_referrals', 'fee_logs',
      'referral_earnings', 'payments', 'transactions', 'withdrawals', 'users'
    ];
    
    let deletedTables = 0;
    
    for (const table of tablesToDrop) {
      try {
        await client.query(`DROP TABLE IF EXISTS ${table} CASCADE`);
        console.log(`   ✅ Table "${table}" supprimée`);
        deletedTables++;
      } catch (error) {
        console.log(`   ⚠️ Erreur suppression "${table}": ${error.message}`);
      }
    }
    
    await client.query('COMMIT');
    console.log(`\n✅ ${deletedTables} tables supprimées avec succès !`);
    return true;
    
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('❌ Erreur lors de la suppression:', error.message);
    return false;
  } finally {
    client.release();
  }
}

// Fonction pour exporter la base de données
async function exportDatabase() {
  try {
    console.log('💾 Export de la base de données...\n');
    
    // Créer le dossier d'export s'il n'existe pas
    const exportDir = path.join(__dirname, 'database_backups');
    if (!fs.existsSync(exportDir)) {
      fs.mkdirSync(exportDir, { recursive: true });
    }
    
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const exportFile = path.join(exportDir, `backup-${timestamp}.sql`);
    
    // Récupérer la structure des tables
    const tables = [
      'users', 'withdrawals', 'transactions', 'payments',
      'referral_earnings', 'fee_logs', 'valid_referrals',
      'deposits', 'user_states'
    ];
    
    let exportContent = '-- COVESTING BOT DATABASE EXPORT\n';
    exportContent += `-- Date: ${new Date().toLocaleString()}\n`;
    exportContent += '-- Generated by Database Manager\n\n';
    
    // Pour chaque table, exporter la structure et les données
    for (const table of tables) {
      try {
        // Vérifier si la table existe
        const tableExists = await pool.query(`
          SELECT EXISTS (
            SELECT FROM information_schema.tables 
            WHERE table_name = $1 
            AND table_schema = 'public'
          )
        `, [table]);
        
        if (tableExists.rows[0].exists) {
          console.log(`   📦 Export table "${table}"...`);
          
          // 1. Obtenir la structure de la table
          const columnsResult = await pool.query(`
            SELECT 
              column_name,
              udt_name as data_type,
              character_maximum_length,
              is_nullable,
              column_default
            FROM information_schema.columns
            WHERE table_name = $1
            ORDER BY ordinal_position
          `, [table]);
          
          if (columnsResult.rows.length > 0) {
            exportContent += `-- Structure de la table ${table}\n`;
            exportContent += `CREATE TABLE IF NOT EXISTS ${table} (\n`;
            
            const columns = columnsResult.rows.map(col => {
              let colDef = `  ${col.column_name} ${col.data_type.toUpperCase()}`;
              
              // Ajouter la longueur pour les types caractères
              if (col.character_maximum_length) {
                colDef += `(${col.character_maximum_length})`;
              }
              
              // Gérer les types spécifiques
              if (col.data_type === 'numeric' || col.data_type === 'decimal') {
                // Pour numeric, vérifier precision et scale
                const numericInfo = col.column_name === 'user_id' ? 'BIGINT' : 'NUMERIC';
                colDef = `  ${col.column_name} ${numericInfo}`;
              } else if (col.data_type === 'int8') {
                colDef = `  ${col.column_name} BIGINT`;
              } else if (col.data_type === 'int4') {
                colDef = `  ${col.column_name} INTEGER`;
              } else if (col.data_type === 'bool') {
                colDef = `  ${col.column_name} BOOLEAN`;
              } else if (col.data_type === 'jsonb') {
                colDef = `  ${col.column_name} JSONB`;
              } else if (col.data_type === 'text') {
                colDef = `  ${col.column_name} TEXT`;
              } else if (col.data_type === 'timestamp') {
                colDef = `  ${col.column_name} TIMESTAMP`;
              }
              
              if (col.is_nullable === 'NO') {
                colDef += ' NOT NULL';
              }
              
              if (col.column_default) {
                colDef += ` DEFAULT ${col.column_default}`;
              }
              
              return colDef;
            });
            
            // Ajouter les contraintes PRIMARY KEY
            const constraintsResult = await pool.query(`
              SELECT 
                tc.constraint_type,
                kcu.column_name,
                ccu.table_name AS foreign_table,
                ccu.column_name AS foreign_column
              FROM information_schema.table_constraints tc
              LEFT JOIN information_schema.key_column_usage kcu
                ON tc.constraint_name = kcu.constraint_name
              LEFT JOIN information_schema.constraint_column_usage ccu
                ON tc.constraint_name = ccu.constraint_name
              WHERE tc.table_name = $1
              ORDER BY tc.constraint_type, kcu.column_name
            `, [table]);
            
            exportContent += columns.join(',\n');
            
            // Ajouter les contraintes
            const constraints = [];
            for (const constraint of constraintsResult.rows) {
              if (constraint.constraint_type === 'PRIMARY KEY') {
                constraints.push(`  PRIMARY KEY (${constraint.column_name})`);
              } else if (constraint.constraint_type === 'UNIQUE') {
                constraints.push(`  UNIQUE (${constraint.column_name})`);
              }
              // Note: Les FOREIGN KEY sont plus complexes à gérer
            }
            
            if (constraints.length > 0) {
              exportContent += ',\n' + constraints.join(',\n');
            }
            
            exportContent += '\n);\n\n';
            
            // 2. Exporter les données
            try {
              const data = await pool.query(`
                SELECT * FROM ${table} 
                ORDER BY ${columnsResult.rows[0].column_name}
              `);
              
              if (data.rows.length > 0) {
                exportContent += `-- Données de la table ${table} (${data.rows.length} lignes)\n`;
                
                for (const row of data.rows) {
                  const columns = Object.keys(row);
                  const values = columns.map(col => {
                    const value = row[col];
                    
                    // Gérer les valeurs NULL
                    if (value === null || value === undefined) {
                      return 'NULL';
                    }
                    
                    // Gérer les chaînes de caractères
                    if (typeof value === 'string') {
                      // Échapper les apostrophes simples
                      const escaped = value.replace(/'/g, "''");
                      return `'${escaped}'`;
                    }
                    
                    // Gérer les booléens
                    if (typeof value === 'boolean') {
                      return value ? 'TRUE' : 'FALSE';
                    }
                    
                    // Gérer les dates
                    if (value instanceof Date) {
                      return `'${value.toISOString()}'`;
                    }
                    
                    // Gérer les tableaux PostgreSQL
                    if (Array.isArray(value)) {
                      return `'${JSON.stringify(value)}'`;
                    }
                    
                    // Gérer les objets (JSONB)
                    if (typeof value === 'object' && value !== null) {
                      return `'${JSON.stringify(value)}'`;
                    }
                    
                    // Pour les nombres
                    return value;
                  });
                  
                  exportContent += `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${values.join(', ')});\n`;
                }
                exportContent += '\n';
                
                console.log(`   ✅ "${table}": ${data.rows.length} lignes exportées`);
              } else {
                console.log(`   ✅ "${table}": 0 lignes (table vide)`);
              }
            } catch (dataError) {
              console.log(`   ⚠️ Erreur données "${table}": ${dataError.message}`);
            }
          } else {
            console.log(`   ⚠️ Table "${table}" n'a pas de colonnes ou n'existe pas`);
          }
        }
      } catch (error) {
        console.log(`   ⚠️ Erreur export table "${table}": ${error.message}`);
      }
    }
    
    // Écrire le fichier SQL
    fs.writeFileSync(exportFile, exportContent, 'utf8');
    
    // Exporter aussi en JSON (méthode plus fiable)
    console.log('\n📤 Export en format JSON...');
    const jsonFile = path.join(exportDir, `backup-${timestamp}.json`);
    const exportData = {};
    
    for (const table of tables) {
      try {
        // Vérifier d'abord si la table existe
        const tableExists = await pool.query(`
          SELECT EXISTS (
            SELECT FROM information_schema.tables 
            WHERE table_name = $1 
            AND table_schema = 'public'
          )
        `, [table]);
        
        if (tableExists.rows[0].exists) {
          const data = await pool.query(`SELECT * FROM ${table}`);
          exportData[table] = data.rows;
          console.log(`   ✅ JSON "${table}": ${data.rows.length} lignes`);
        } else {
          exportData[table] = [];
          console.log(`   ⚠️ JSON "${table}": table n'existe pas`);
        }
      } catch (error) {
        exportData[table] = [];
        console.log(`   ❌ Erreur JSON "${table}": ${error.message}`);
      }
    }
    
    // Sauvegarder en JSON
    fs.writeFileSync(jsonFile, JSON.stringify(exportData, null, 2), 'utf8');
    
    console.log('\n' + '='.repeat(50));
    console.log('✅ EXPORT TERMINÉ AVEC SUCCÈS !');
    console.log('='.repeat(50));
    console.log(`\n📁 Fichiers créés :`);
    console.log(`   • SQL: ${exportFile}`);
    console.log(`   • JSON: ${jsonFile}`);
    console.log(`\n📊 Statistiques :`);
    
    for (const [table, data] of Object.entries(exportData)) {
      console.log(`   • ${table}: ${data.length} lignes`);
    }
    
    return { sqlFile: exportFile, jsonFile: jsonFile };
    
  } catch (error) {
    console.error('❌ Erreur lors de l\'export:', error.message);
    console.error('Stack trace:', error.stack);
    return null;
  }
}

// Fonction pour importer une base de données
async function importDatabase() {
  try {
    console.log('📥 Import de la base de données...\n');
    
    const importDir = path.join(__dirname, 'database_backups');
    
    // Vérifier si le dossier existe
    if (!fs.existsSync(importDir)) {
      console.log('❌ Aucun dossier de sauvegarde trouvé.');
      return false;
    }
    
    // Lister les fichiers de sauvegarde
    const files = fs.readdirSync(importDir)
      .filter(file => file.endsWith('.sql') || file.endsWith('.json'))
      .sort()
      .reverse(); // Les plus récents en premier
    
    if (files.length === 0) {
      console.log('❌ Aucun fichier de sauvegarde trouvé.');
      return false;
    }
    
    console.log('📋 Fichiers de sauvegarde disponibles :');
    files.forEach((file, index) => {
      const filePath = path.join(importDir, file);
      const stats = fs.statSync(filePath);
      console.log(`   ${index + 1}. ${file} (${(stats.size / 1024).toFixed(2)} KB, ${new Date(stats.mtime).toLocaleString()})`);
    });
    
    const choice = await askQuestion('\nNuméro du fichier à importer (1-' + files.length + ') : ');
    const index = parseInt(choice) - 1;
    
    if (isNaN(index) || index < 0 || index >= files.length) {
      console.log('❌ Choix invalide.');
      return false;
    }
    
    const selectedFile = path.join(importDir, files[index]);
    console.log(`\n📁 Fichier sélectionné : ${selectedFile}`);
    
    // Confirmation
    const confirmation = await askQuestion('⚠️  Cette opération va écraser les données actuelles. Continuer ? (o/n) : ');
    if (confirmation.toLowerCase() !== 'o') {
      console.log('❌ Import annulé.');
      return false;
    }
    
    const client = await pool.connect();
    
    try {
      await client.query('BEGIN');
      
      if (selectedFile.endsWith('.sql')) {
        // Import SQL
        console.log('📖 Lecture du fichier SQL...');
        const sqlContent = fs.readFileSync(selectedFile, 'utf8');
        
        // Diviser par instructions SQL
        const statements = sqlContent.split(';').filter(stmt => stmt.trim());
        
        console.log(`📝 Exécution de ${statements.length} instructions SQL...`);
        
        for (let i = 0; i < statements.length; i++) {
          try {
            await client.query(statements[i]);
            console.log(`   ✅ Instruction ${i + 1}/${statements.length} exécutée`);
          } catch (error) {
            console.log(`   ⚠️ Erreur instruction ${i + 1}: ${error.message}`);
          }
        }
        
      } else if (selectedFile.endsWith('.json')) {
        // Import JSON
        console.log('📖 Lecture du fichier JSON...');
        const jsonContent = fs.readFileSync(selectedFile, 'utf8');
        const importData = JSON.parse(jsonContent);
        
        // D'abord vider les tables existantes
        const tables = Object.keys(importData).reverse(); // Inverser pour les dépendances
        
        console.log('🗑️  Vidage des tables existantes...');
        for (const table of tables) {
          try {
            await client.query(`DELETE FROM ${table}`);
            console.log(`   ✅ Table "${table}" vidée`);
          } catch (error) {
            console.log(`   ⚠️ Impossible de vider "${table}"`);
          }
        }
        
        // Insérer les données
        console.log('\n📥 Insertion des données...');
        for (const [table, data] of Object.entries(importData)) {
          if (data.length > 0) {
            console.log(`   📋 Table "${table}" : ${data.length} lignes à insérer`);
            
            // Récupérer les colonnes de la table
            const columnsResult = await client.query(`
              SELECT column_name 
              FROM information_schema.columns 
              WHERE table_name = $1 
              ORDER BY ordinal_position
            `, [table]);
            
            const columns = columnsResult.rows.map(row => row.column_name);
            
            // Insérer les données
            for (const row of data) {
              const values = columns.map(col => {
                const value = row[col];
                if (value === null || value === undefined) return 'NULL';
                if (typeof value === 'string') return `'${value.replace(/'/g, "''")}'`;
                if (typeof value === 'object') return `'${JSON.stringify(value).replace(/'/g, "''")}'`;
                return value;
              });
              
              try {
                await client.query(`
                  INSERT INTO ${table} (${columns.join(', ')}) 
                  VALUES (${values.join(', ')})
                `);
              } catch (error) {
                console.log(`   ⚠️ Erreur insertion dans "${table}": ${error.message}`);
              }
            }
            
            console.log(`   ✅ Table "${table}" importée`);
          }
        }
      }
      
      await client.query('COMMIT');
      console.log('\n✅ Import terminé avec succès !');
      return true;
      
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('❌ Erreur lors de l\'import:', error.message);
      return false;
    } finally {
      client.release();
    }
    
  } catch (error) {
    console.error('❌ Erreur import:', error.message);
    return false;
  }
}

// Fonction pour afficher les statistiques
async function showStatistics() {
  try {
    console.log('📊 Statistiques de la base de données...\n');
    
    const stats = await pool.query(`
      SELECT 
        (SELECT COUNT(*) FROM users) as total_users,
        (SELECT COUNT(*) FROM users WHERE plan IS NOT NULL) as users_with_plan,
        (SELECT COUNT(*) FROM withdrawals WHERE status = 'approved') as approved_withdrawals,
        (SELECT SUM(amount) FROM withdrawals WHERE status = 'approved') as total_withdrawn,
        (SELECT COUNT(*) FROM payments WHERE status = 'confirmed') as confirmed_payments,
        (SELECT SUM(amount) FROM payments WHERE status = 'confirmed') as total_deposits,
        (SELECT COUNT(*) FROM valid_referrals) as valid_referrals,
        (SELECT COUNT(*) FROM transactions) as total_transactions
    `);
    
    const data = stats.rows[0];
    
    console.log('👥 Utilisateurs :');
    console.log(`   • Total : ${data.total_users || 0}`);
    console.log(`   • Avec plan : ${data.users_with_plan || 0}`);
    
    console.log('\n💰 Finances :');
    console.log(`   • Dépôts : ${data.confirmed_payments || 0} (${(parseFloat(data.total_deposits) || 0).toFixed(2)} SOL)`);
    console.log(`   • Retraits : ${data.approved_withdrawals || 0} (${(parseFloat(data.total_withdrawn) || 0).toFixed(2)} SOL)`);
    
    console.log('\n📈 Réseau :');
    console.log(`   • Parrainages valides : ${data.valid_referrals || 0}`);
    console.log(`   • Transactions : ${data.total_transactions || 0}`);
    
    // Dernières activités
    console.log('\n⏰ Dernières activités :');
    
    const lastUsers = await pool.query(`
      SELECT username, created_at 
      FROM users 
      ORDER BY created_at DESC 
      LIMIT 3
    `);
    
    console.log('   Derniers utilisateurs :');
    lastUsers.rows.forEach(user => {
      console.log(`   • ${user.username || 'Anonyme'} - ${new Date(user.created_at).toLocaleDateString()}`);
    });
    
    const lastWithdrawals = await pool.query(`
      SELECT amount, status, created_at 
      FROM withdrawals 
      ORDER BY created_at DESC 
      LIMIT 3
    `);
    
    console.log('\n   Derniers retraits :');
    lastWithdrawals.rows.forEach(w => {
      console.log(`   • ${parseFloat(w.amount).toFixed(2)} SOL (${w.status}) - ${new Date(w.created_at).toLocaleDateString()}`);
    });
    
  } catch (error) {
    console.error('❌ Erreur statistiques:', error.message);
  }
}

// Menu principal
async function main() {
  console.clear();
  console.log('🛠️  GESTIONNAIRE DE BASE DE DONNÉES - COVESTING BOT');
  console.log('='.repeat(55) + '\n');
  
  console.log('Options disponibles :');
  console.log('1. Vérifier l\'état actuel');
  console.log('2. Créer les tables manquantes');
  console.log('3. Supprimer toutes les tables (DANGER !)');
  console.log('4. Exporter la base de données');
  console.log('5. Importer une sauvegarde');
  console.log('6. Afficher les statistiques');
  console.log('7. Quitter\n');
  
  const choice = await askQuestion('Votre choix (1-7) : ');
  
  switch(choice) {
    case '1':
      await checkCurrentState();
      break;
    case '2':
      await createCompleteDatabase();
      break;
    case '3':
      await deleteAllTables();
      break;
    case '4':
      await exportDatabase();
      break;
    case '5':
      await importDatabase();
      break;
    case '6':
      await showStatistics();
      break;
    case '7':
      console.log('👋 Au revoir !');
      await pool.end();
      process.exit(0);
      break;
    default:
      console.log('❌ Choix invalide');
  }
  
  // Demander si continuer
  const continueChoice = await askQuestion('\nVoulez-vous effectuer une autre opération ? (o/n) : ');
  if (continueChoice.toLowerCase() === 'o') {
    console.log('\n');
    await main();
  } else {
    console.log('👋 Fermeture...');
    await pool.end();
  }
}

// Gestion des erreurs
process.on('uncaughtException', (error) => {
  console.error('\n💥 Erreur fatale:', error.message);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('\n💥 Rejet non géré:', reason);
  process.exit(1);
});

// Exécution
if (require.main === module) {
  main().catch(error => {
    console.error('\n💥 Erreur:', error.message);
    process.exit(1);
  });
}

module.exports = {
  createCompleteDatabase,
  checkCurrentState,
  deleteAllTables,
  exportDatabase,
  importDatabase,
  showStatistics
};
