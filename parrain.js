const fs = require('fs');

function findAwaitGetUserToFixedIssues() {
  try {
    const code = fs.readFileSync('bot.js', 'utf8');
    const lines = code.split('\n');
    
    console.log('🔍 Recherche des problèmes avec (await getUser(...)).toFixed...\n');
    
    lines.forEach((line, index) => {
      // Cherche le pattern dangereux
      if (line.includes('await getUser') && line.includes('.toFixed')) {
        console.log(`=== Ligne ${index + 1} ======================`);
        console.log(`Problème: ${line.trim()}`);
        
        // Cherche 2 lignes avant et après
        const start = Math.max(0, index - 2);
        const end = Math.min(lines.length - 1, index + 2);
        
        console.log('Contexte:');
        for (let i = start; i <= end; i++) {
          const marker = i === index ? '>>>' : '   ';
          console.log(`${marker} ${i + 1}: ${lines[i].trim()}`);
        }
        
        // Correction
        const corrected = line.replace(
          /\(\s*\(\s*await getUser\([^)]+\)\)\.(\w+)\s*\|\|\s*0\)\.toFixed/g,
          '(parseFloat((await getUser($1)).$2) || 0).toFixed'
        );
        
        console.log(`\nCorrection suggérée:`);
        console.log(`   ${corrected.trim()}`);
        console.log('=====================================\n');
      }
    });
    
  } catch (error) {
    console.error('❌ Erreur:', error.message);
  }
}

findAwaitGetUserToFixedIssues();
