# CodyZen sandbox — Python 3.12, সাধারণ প্যাকেজসহ।
# sandbox-এ ইন্টারনেট বন্ধ, তাই pip install চলে না; দরকারি প্যাকেজ আগেই এখানে রাখা।
FROM python:3.12-slim
RUN pip install --no-cache-dir \
      requests numpy pandas flask fastapi pydantic pytest beautifulsoup4 pyyaml rich python-dateutil \
 && rm -rf /root/.cache
