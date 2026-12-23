// Mide el umbral de parecido (MIN_VEC) con preguntas en español. Uso: node test/calibrate.ts
import { join } from 'node:path';
import { loadEmbedder } from '../src/embedder.ts';

const NOTES = [
  'El casero dijo que el alquiler sube a 950 soles desde marzo',
  'Para grabar la pantalla usar Cap, alternativa gratis a Loom',
  'Examen final de redes el viernes 18 a las 10 am, entra subneteo y VLAN',
  'Receta de la abuela: ají de gallina con pan remojado, leche evaporada y nueces',
  'La doctora recomendó tomar vitamina D en el desayuno durante tres meses',
  'Contraseña del wifi de la oficina está pegada debajo del router',
  'Idea de tesis: detectar plagas en cultivos de café con fotos del celular',
  'Vuelo a Cusco sale 6:40 am, llegar dos horas antes, asiento 14C',
  'Lucía cumple años el 3 de octubre y le gustan los libros de misterio',
  'Para matar un proceso que ocupa un puerto en Windows: netstat -ano y luego taskkill /PID',
];
const YES: [string, number][] = [
  ['¿cuánto voy a pagar por el departamento?', 0], ['programa para filmar mi monitor', 1], ['¿cuándo es la prueba de la universidad?', 2],
  ['¿cómo se prepara el plato de pollo?', 3], ['¿qué suplemento me indicó el médico?', 4], ['¿dónde está la clave de internet del trabajo?', 5],
  ['proyecto de investigación sobre agricultura', 6], ['¿a qué hora despega mi avión?', 7], ['¿qué le regalo a mi amiga?', 8], ['cerrar programa que usa el puerto 3000', 9],
];
const NO = ['¿cuál es la capital de Mongolia?', '¿cómo se cambia una llanta?', '¿quién ganó el mundial de fútbol?', 'número de mi pasaporte', '¿qué película vi anoche?',
  'precio del dólar hoy', 'rutina de ejercicios para piernas', '¿cómo se llama mi perro?', 'letra del himno nacional', 'garantía de la lavadora'];

let t = performance.now();
const embed = await loadEmbedder(join(import.meta.dirname, '../models/minilm'));
console.log('carga ms', Math.round(performance.now() - t));
const one = async (body: string, title = '') => (await embed([{ title, body }]))[0];
const notes = await Promise.all(NOTES.map((n) => one(n, n.slice(0, 40))));
const sim = (a: Float32Array, b: Float32Array) => a.reduce((s, x, i) => s + x * b[i], 0);
let first = 0;
const good: number[] = [], bad: number[] = [];
for (const [q, want] of YES) {
  const [v] = await one(q);
  const s = notes.map((n) => sim(v, n[0]));
  if (s.indexOf(Math.max(...s)) === want) first++;
  good.push(s[want]);
}
for (const q of NO) { const [v] = await one(q); bad.push(Math.max(...notes.map((n) => sim(v, n[0])))); }
const f = (a: number[]) => a.sort((x, y) => x - y).map((x) => x.toFixed(2)).join(' ');
console.log(`aciertos en primer lugar: ${first}/${YES.length}`);
console.log('debería encontrar:', f(good));
console.log('no debería       :', f(bad));
t = performance.now(); await one(NOTES[0]); console.log('una pregunta ms', Math.round(performance.now() - t));
const long = 'La reunión trató sobre el presupuesto del próximo año y sus prioridades. '.repeat(139).slice(0, 10_000);
t = performance.now(); const w = await one(long); console.log(`nota de 10 000 letras: ${w.length} ventanas, ms`, Math.round(performance.now() - t));
let ticks = 0; const iv = setInterval(() => ticks++, 5); await one(long); clearInterval(iv); console.log('el hilo siguió libre, pulsos:', ticks);
