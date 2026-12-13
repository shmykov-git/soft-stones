import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const template = fs.readFileSync(path.join(root, 'dev', 'template.html'), 'utf8');
const physics = fs.readFileSync(path.join(root, 'dev', 'physics.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'dev', 'app.js'), 'utf8');

if (physics.includes('</script>') || app.includes('</script>')) {
  console.error('source contains </script> and cannot be inlined as-is');
  process.exit(1);
}

const out = template
  .replace('/*__PHYSICS__*/', () => physics)
  .replace('/*__APP__*/', () => app);

fs.writeFileSync(path.join(root, 'soft-stones.html'), out);
console.log('built soft-stones.html', (out.length / 1024).toFixed(1) + ' KB');
