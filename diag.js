const { Pool } = require('pg');
require('dotenv').config();

async function diagnostic() {
  console.log('🔧 DIAGNOSTIC DU SYSTÈME');
  
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });
  
  try {
    // 1. Test connexion
    console.log('1. Test connexion DB...');
    const test = await pool.query('SELECT NOW() as time');
    console.log(`✅ DB OK: ${test.rows[0].time}`);
    
    // 2. Vérifier structure table users
    console.log('2. Structure table users...');
    const columns = await pool.query(`
      SELECT column_name, data_type, is_nullable 
      FROM information_schema.columns 
      WHERE table_name = 'users' 
      ORDER BY ordinal_position
    `);
    
    console.log('Colonnes users:');
    columns.rows.forEach(col => {
      console.log(`  - ${col.column_name} (${col.data_type})`);
    });
    
    // 3. Vérifier un utilisateur spécifique
    const userId = 7673698655; // Remplacez par un ID réel
    console.log(`3. Vérification utilisateur ${userId}...`);
    
    const user = await pool.query('SELECT * FROM users WHERE user_id = $1', [userId]);
    
    if (user.rows.length === 0) {
      console.log(`❌ Utilisateur ${userId} NON TROUVÉ!`);
      
      // Créer l'utilisateur
      console.log('Création utilisateur...');
      await pool.query(`
        INSERT INTO users (user_id, username, main_balance, trading_balance, referral_balance)
        VALUES ($1, $2, 0, 0, 0)
      `, [userId, 'user' + userId]);
      
      console.log(`✅ Utilisateur ${userId} créé`);
    } else {
      console.log(`✅ Utilisateur trouvé:`, {
        id: user.rows[0].user_id,
        solde: user.rows[0].main_balance,
        plan: user.rows[0].plan,
        lifetime: user.rows[0].lifetime_trading_earnings
      });
    }
    
    // 4. Tester une mise à jour
    console.log('4. Test mise à jour...');
    const newBalance = 0.01;
    await pool.query(`
      UPDATE users 
      SET main_balance = $1, 
          lifetime_trading_earnings = COALESCE(lifetime_trading_earnings, 0) + $1
      WHERE user_id = $2
    `, [newBalance, userId]);
    
    console.log(`✅ Test mise à jour OK (+${newBalance} SOL)`);
    
    // 5. Vérifier après mise à jour
    const after = await pool.query('SELECT main_balance FROM users WHERE user_id = $1', [userId]);
    console.log(`✅ Nouveau solde: ${after.rows[0].main_balance} SOL`);
    
    console.log('🔧 DIAGNOSTIC TERMINÉ');
    
  } catch (error) {
    console.error('❌ ERREUR DIAGNOSTIC:', error.message);
  } finally {
    await pool.end();
  }
}

diagnostic();
