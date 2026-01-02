const fs = require('fs');
const path = require('path');

const filePath = path.join(__dirname, 'bot.js');
const content = fs.readFileSync(filePath, 'utf8');
const lines = content.split('\n');

console.log('🔍 Recherche des variables const avec +=...\n');

let errorCount = 0;
let inFunction = false;
let currentFunction = '';

lines.forEach((line, index) => {
  // Détecter les fonctions
  if (line.includes('async function') || line.includes('function') && line.includes('(')) {
    inFunction = true;
    currentFunction = line.match(/(?:async\s+)?function\s+(\w+)/)?.[1] || 'anonymous';
  }
  
  if (line.trim() === '}') {
    inFunction = false;
  }
  
  // Chercher const suivi plus tard par +=
  if (line.includes('const ') && inFunction) {
    const varMatch = line.match(/const\s+(\w+)\s*=/);
    if (varMatch) {
      const varName = varMatch[1];
      
      // Chercher cette variable avec += dans les 50 lignes suivantes
      for (let i = index + 1; i < Math.min(index + 50, lines.length); i++) {
        if (lines[i].includes(`${varName} +=`)) {
          console.log(`❌ Ligne ${index + 1} dans ${currentFunction}: const ${varName}`);
          console.log(`   → Modifiée ligne ${i + 1}: ${lines[i].trim()}`);
          console.log('');
          errorCount++;
          break;
        }
      }
    }
  }
});

console.log(`\n✅ ${errorCount} erreurs trouvées.`);
