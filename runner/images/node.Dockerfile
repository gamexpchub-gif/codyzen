# CodyZen sandbox — Node.js 22, সাধারণ প্যাকেজসহ (require দিয়ে পাওয়া যায়, NODE_PATH দেওয়া আছে)।
# sandbox-এ ইন্টারনেট বন্ধ, তাই npm install চলে না; দরকারি প্যাকেজ আগেই এখানে রাখা।
FROM node:22-slim
RUN npm install -g --omit=dev express lodash axios dayjs uuid jest typescript ts-node \
 && npm cache clean --force
ENV NODE_PATH=/usr/local/lib/node_modules
