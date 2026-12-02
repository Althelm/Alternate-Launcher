// Проверка реальной загрузки Temurin 25 на Windows runner перед публикацией.
import { installTemurin } from '../server/java-install.js';
import { findJava } from '../server/launch.js';
const installed = await installTemurin(25);
const found = findJava(25);
if (installed.major !== 25 || found?.major !== 25) throw new Error('Java 25 не найдена после установки');
console.log(`Java ${found.major} проверена: ${found.path}`);
