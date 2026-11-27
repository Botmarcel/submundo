# Submundo do Desconto — backend

Node 20 + Express + PostgreSQL. Serve o site (landing + portal), a API, o painel `/admin` e os redirecionamentos `/go/:id` (que contam os cliques e escondem o seu link de afiliado de quem não é membro).

## O que ele faz
- **Convites validados no servidor.** O código mestre `SUBMUNDO100` (100 usos) é criado sozinho na primeira subida. Cada membro novo ganha 3 códigos de uso único. Com 3 convidados, vira VIP.
- **Sessão por cookie** (HttpOnly, 1 ano). Sem sessão, a API não entrega nenhuma oferta nem link.
- **Ofertas cadastradas no `/admin`**: cola o link de afiliado, preços, cupom e "acaba em X horas". Aparecem no portal em até 1 minuto.
- **Alertas de preço**: o membro define a meta; quando uma oferta chega no preço, o alerta dispara e aparece no admin com botão "Abrir WhatsApp" já com a mensagem pronta.
- **Lista de espera** (nome + WhatsApp) e **estatísticas** (membros, cliques 24h, top ofertas).
- **Telegram (opcional)**: teaser automático de cada oferta nova no seu canal, e aviso no seu chat quando um alerta dispara.
- Imagem de pré-visualização (Open Graph) do ZHERO para WhatsApp/Instagram/Telegram.

## Subir no EasyPanel (VPS KingHost)
1. **Postgres:** no projeto, crie um serviço *Postgres* (ex.: nome `submundo-db`, banco `submundo`). Anote a URL interna de conexão.
2. **App:** crie um serviço *App* a partir deste código (suba a pasta num repositório Git, ou use o upload de arquivos). Build: **Dockerfile** (já está na raiz).
3. **Variáveis de ambiente** (aba Environment), conforme `.env.example`:
   - `DATABASE_URL` — a URL do passo 1
   - `ADMIN_TOKEN` — uma senha longa (16+ caracteres)
   - `SITE_URL` — `https://submundododesconto.com.br`
   - opcionais: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_ADMIN_CHAT_ID`
4. **Porta:** 3000 (proxy do app).
5. **Domínio:** em *Domains*, adicione `submundododesconto.com.br` e `www` e ative o HTTPS (Let's Encrypt). No Registro.br, DNS: registro **A** `@` e `www` apontando para o IP da VPS.
6. Abra `https://submundododesconto.com.br/admin`, entre com o `ADMIN_TOKEN` e cadastre a primeira oferta.

As tabelas são criadas automaticamente na primeira subida.

## Rodar local
```
npm install
export DATABASE_URL=postgres://usuario:senha@localhost:5432/submundo
export ADMIN_TOKEN=uma-senha-com-16-ou-mais-caracteres
export SITE_URL=http://localhost:3000
npm start
```

## Limites desta versão
- Quem perde o cookie (troca de aparelho ou limpa o navegador) precisa de um código novo. Dá para criar um login por WhatsApp na fase 2.
- O aviso do alerta de preço **não é automático para o membro**: o sistema detecta e mostra no admin; você toca em "Abrir WhatsApp" (ou, depois, ligamos a API oficial do WhatsApp).
- O Telegram posta só o teaser (sem link de afiliado), porque o clube é fechado.
- Os `/go/:id` só funcionam com sessão de membro: link de afiliado nunca fica exposto no HTML.
