pipeline {
    agent any

    options {
        disableConcurrentBuilds()
        timeout(time: 40, unit: 'MINUTES')
    }

    stages {
        stage('Checkout') {
            steps {
                git url: 'https://github.com/lwyx2000/koodo-reader.git',
                     branch: 'dev',
                     credentialsId: '8695ee47-da56-48c6-845e-0631ba4db951'
            }
        }

        // 前端 build 在 Jenkins 节点完成（该环境 npmmirror 已验证可用），
        // 避免把耗时的 npm install 放进 docker build 受网络波动影响。
        stage('Build frontend') {
            steps {
                script {
                    def nodeHome = tool 'nodejs'
                    env.PATH = "${nodeHome}/bin:${env.PATH}"
                }
                sh '''
                    set -e
                    node -v
                    npm -v
                    npm config set registry https://registry.npmmirror.com
                    # 跳过 electron 相关的 postinstall，只构建 React 前端
                    cp package.json package.json.bak
                    sed -i 's#"postinstall": "[^"]*"#"postinstall": ""#g' package.json
                    sed -i 's#"build": "react-scripts build"#"build": "react-scripts --openssl-legacy-provider build"#g' package.json
                    npm install --legacy-peer-deps --ignore-scripts
                    mv package.json.bak package.json
                    GENERATE_SOURCEMAP=false npm run build
                    echo "--- build output ---"
                    ls -la build/ | head
                '''
            }
        }

        // 同步源码配置 + build 产物到宿主部署目录；电子书数据在 /mnt/mydatac/ebook，不受影响
        stage('Sync to 53') {
            steps {
                sh '''
                    set -e
                    DEPLOY_DIR=/home/sos/apps/koodo-reader-src
                    ssh -o StrictHostKeyChecking=no sos@192.168.3.53 "mkdir -p $DEPLOY_DIR"
                    tar czf /tmp/koodo-src.tgz \
                      Dockerfile Dockerfile.server nginx.conf docker-compose.yml .dockerignore \
                      build/ server/index.js server/package.json server/package-lock.json server/scripts/
                    scp -o StrictHostKeyChecking=no /tmp/koodo-src.tgz \
                      sos@192.168.3.53:$DEPLOY_DIR/koodo-src.tgz
                    ssh -o StrictHostKeyChecking=no sos@192.168.3.53 \
                      "cd $DEPLOY_DIR && tar xzf koodo-src.tgz && rm -f koodo-src.tgz"
                    rm -f /tmp/koodo-src.tgz
                '''
            }
        }

        // 容器化构建 + 重建；书在宿主卷，容器重建不丢数据
        stage('Build & Deploy containers') {
            steps {
                sh '''
                    set -e
                    ssh -o StrictHostKeyChecking=no sos@192.168.3.53 '
                        set -e
                        cd /home/sos/apps/koodo-reader-src
                        mkdir -p /mnt/mydatac/ebook
                        docker compose build
                        docker compose up -d --force-recreate --remove-orphans
                        echo "--- running containers ---"
                        docker compose ps
                    '
                '''
            }
        }

        stage('Verify') {
            steps {
                sh '''
                    set -e
                    for i in $(seq 1 30); do
                      code=$(ssh -o StrictHostKeyChecking=no sos@192.168.3.53 \
                        "curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8101/api/health || true")
                      echo "verify try $i: HTTP $code"
                      [ "$code" = "200" ] && exit 0
                      sleep 3
                    done
                    echo "verify failed"
                    exit 1
                '''
            }
        }
    }
}
