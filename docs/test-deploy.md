# 部署手册





## linux server打包并启动

ps -ef | grep node | grep -v grep | awk '{print $2}' | xargs kill -9

rm -rf /home/terminal/*

rm -rf /home/terminal/.*



##上传文件后

cd /home/terminal

unzip terminal-ct-source.zip

npm install --omit=dev

cd /home

./start-terminal.sh

tail -f /tmp/terminal-ct-server.out



## linux agent打包并启动

ps -ef | grep node | grep -v grep | awk '{print $2}' | xargs kill -9

rm -rf /home/terminal/*

rm -rf /home/terminal/.*



##上传文件后

cd /home/terminal

unzip terminal-ct-source.zip

npm install --omit=dev

npm run package:agent:linux:x64

rm -rf /home/terminal-ct/agent

cp -r /home/terminal/dist/terminal-ct-agent-linux-x64 /home/terminal-ct/agent

cd /home

cp /home/terminal-ct/agent.config.json /home/terminal-ct/config

./startTerminalAgent.sh

tail -f /tmp/terminal-ct-agent.out

