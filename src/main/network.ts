import dns from "node:dns"
import net from "node:net"

/**
 * Reglage des liaisons sortantes de JARVIS, a appeler une fois au demarrage.
 *
 * Par defaut, Node essaie l'IPv6 puis l'IPv4 en n'accordant que 250 ms a
 * chaque tentative. Sur une liaison lente (le PC passe par la 4G tant que la
 * fibre n'est pas revenue : une connexion met 600 a 900 ms a s'ouvrir), aucune
 * tentative n'aboutit a temps, elles s'enchainent, et chaque nouvelle liaison
 * chiffree coute plus de 3 s au lieu de 2. Mesure le 17/11/2026 vers le
 * service de voix : 3,1 a 3,4 s avant, 2,0 s apres.
 *
 * On commence donc par l'IPv4 et on laisse 2 s a chaque tentative ; l'autre
 * famille d'adresses reste essayee si la premiere echoue.
 */
export function tuneNetwork(): void {
  try {
    dns.setDefaultResultOrder("ipv4first")
    net.setDefaultAutoSelectFamilyAttemptTimeout(2000)
  } catch {
    /* version de Node plus ancienne : reglages d'origine */
  }
}
