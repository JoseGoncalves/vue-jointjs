<template>
  <div class="diagram-container">
    <div class="control-panel">
      <input v-model="searchQuery" @input="handleSearch" placeholder="搜索实体..." class="search-input" />
      <button @click="toggleSearchMode" class="toggle-button">
        {{ isExactSearch ? '精确' : '模糊' }}
      </button>
      <button @click="resetView" class="reset-button">重置视图</button>
    </div>
    <div ref="chartContainer" class="chart"></div>
  </div>
</template>

<script>
import { ref, onMounted, onUnmounted } from 'vue';
import ForceGraph3D from '3d-force-graph';
import * as THREE from 'three';
import SpriteText from 'three-spritetext';

export default {
  name: 'ERMDiagram3D',
  setup() {
    const chartContainer = ref(null);
    const selectedNode = ref(null);
    const searchQuery = ref('');
    const isExactSearch = ref(false); // 添加精确搜索模式状态
    let graph = null;

    const loadData = async () => {
      try {
        console.log('开始加载数据...');
        const response = await fetch('data/data_2.json');
        if (!response.ok) {
          throw new Error(`HTTP error! status: ${response.status}`);
        }
        const data = await response.json();
        console.log('数据加载成功:', data);
        return {
          nodes: data.entities,
          links: data.relationships
        };
      } catch (error) {
        console.error('Error loading data:', error);
        return null;
      }
    };

    const handleSearch = () => {
      if (!graph || !searchQuery.value) return;

      const searchTerm = searchQuery.value.toLowerCase();
      const matchedNode = graph.graphData().nodes.find(node => {
        const nodeName = node.name.toLowerCase();
        return isExactSearch.value 
          ? nodeName === searchTerm 
          : nodeName.includes(searchTerm);
      });

      if (matchedNode) {
        focusOnNode(matchedNode);
        selectedNode.value = matchedNode;
        displayNodeInfo(matchedNode);
      }
    };

    const toggleSearchMode = () => {
      isExactSearch.value = !isExactSearch.value;
      // 如果有搜索内容，重新执行搜索
      if (searchQuery.value) {
        handleSearch();
      }
    };

    const focusOnNode = (node) => {
      const distance = 100;
      const distRatio = 1 + distance / Math.hypot(node.x, node.y, node.z);
      graph.cameraPosition(
        { x: node.x * distRatio, y: node.y * distRatio, z: node.z * distRatio },
        node,
        1500
      );
    };

    const displayNodeInfo = (node) => {
      // 移除之前的信息框
      const existingInfo = document.querySelector('.dynamic-node-info');
      if (existingInfo) {
        existingInfo.remove();
      }

      const infoDiv = document.createElement('div');
      infoDiv.className = 'dynamic-node-info';

      // 查找与当前节点相关的链接
      const relatedLinks = graph.graphData().links.filter(link => {
        return link.source === node || link.target === node;
      });

      let infoHTML = `<div class="dynamic-node-info-content">`;
      infoHTML += `<h4>${node.name}</h4>`;

      // 显示节点属性
      infoHTML += '<div class="attributes-section"><h5>属性</h5>';
      if (node.attributes && node.attributes.length) {
        infoHTML += '<ul>';
        node.attributes.forEach(attr => {
          infoHTML += `<li>${attr.name}`;
          if (attr.domainName) infoHTML += ` (Domain: ${attr.domainName})`;
          if (attr.identifier) infoHTML += ' (Identifier)';
          infoHTML += '</li>';
        });
        infoHTML += '</ul>';
      } else {
        infoHTML += '<p>无属性</p>';
      }
      infoHTML += '</div>';

      // 显示相关实体关系
      infoHTML += '<div class="links-section"><h5>关系</h5>';

      // 添加关系图
      if (relatedLinks.length > 0) {
        // 获取相关节点
        const relatedNodes = relatedLinks.map(link => {
          return link.source === node ? link.target : link.source;
        });

        const numRelatedNodes = relatedNodes.length;
        const graphSize = Math.max(200, Math.min(400, numRelatedNodes * 40)); // 根据关系数量调整大小

        infoHTML += `<div class="relationship-graph">`;
        infoHTML += `<svg width="${graphSize}" height="${graphSize}">`;
        const centerX = graphSize / 2;
        const centerY = graphSize / 2;
        const radius = graphSize * 0.35;

        // 存储节点位置
        const nodePositions = [];
        nodePositions.push({ x: centerX, y: centerY, name: node.name });

        // 计算相关节点的位置
        relatedNodes.forEach((relatedNode, index) => {
          const angle = (2 * Math.PI / numRelatedNodes) * index - Math.PI / 2; // 从顶部开始
          const x = centerX + radius * Math.cos(angle);
          const y = centerY + radius * Math.sin(angle);
          nodePositions.push({ x, y, name: relatedNode.name });
        });

        // 绘制从中心节点到相关节点的连线
        for (let i = 1; i < nodePositions.length; i++) {
          const fromX = nodePositions[0].x;
          const fromY = nodePositions[0].y;
          const toX = nodePositions[i].x;
          const toY = nodePositions[i].y;
          infoHTML += `<line x1="${fromX}" y1="${fromY}" x2="${toX}" y2="${toY}" stroke="#999" stroke-width="2"/>`;
        }

        // 绘制节点
        nodePositions.forEach((pos, index) => {
          const nodeColor = index === 0 ? '#FF6B6B' : '#4ECDC4'; // 中心节点用红色，其他用蓝绿色
          const nodeRadius = index === 0 ? 12 : 8;
          infoHTML += `<circle cx="${pos.x}" cy="${pos.y}" r="${nodeRadius}" fill="${nodeColor}" stroke="#fff" stroke-width="2"/>`;
          
          // 节点名称标签
          const textY = pos.y + (index === 0 ? -18 : -12);
          infoHTML += `<text x="${pos.x}" y="${textY}" text-anchor="middle" font-size="12" font-weight="bold" fill="#333">${pos.name}</text>`;
        });

        infoHTML += '</svg>';
        infoHTML += '</div>'; // 结束关系图部分

        // 显示关系详情列表
        infoHTML += '<div class="relationship-details">';
        infoHTML += '<h6>关系详情</h6>';
        infoHTML += '<ul>';
        relatedLinks.forEach(link => {
          const targetNode = link.source === node ? link.target : link.source;
          const relationshipType = link.type || '关联';
          infoHTML += `<li><span class="relationship-type">${relationshipType}</span> → ${targetNode.name}</li>`;
        });
        infoHTML += '</ul>';
        infoHTML += '</div>';
      } else {
        infoHTML += '<p>无相关实体</p>';
      }
      infoHTML += '</div>'; // 结束关系部分

      infoHTML += '</div>'; // 结束整个内容区域

      infoDiv.innerHTML = infoHTML;

      // 计算信息框的最佳显示位置
      const calculateOptimalPosition = () => {
        const containerRect = chartContainer.value.getBoundingClientRect();
        const containerWidth = containerRect.width;
        const containerHeight = containerRect.height;
        
        // 使用 Three.js 方法获取节点在屏幕上的2D坐标
        const nodeVector = new THREE.Vector3(node.x, node.y, node.z);
        nodeVector.project(graph.camera());
        
        const nodeScreenPos = {
          x: (nodeVector.x * 0.5 + 0.5) * containerWidth,
          y: (-nodeVector.y * 0.5 + 0.5) * containerHeight
        };
        
        // 信息框的预估尺寸
        const infoBoxWidth = 400;
        const infoBoxHeight = 300;
        
        let positionX, positionY;
        
        // 水平位置计算
        if (nodeScreenPos.x + infoBoxWidth + 50 <= containerWidth) {
          // 节点右侧有足够空间
          positionX = nodeScreenPos.x + 30;
          infoDiv.style.left = `${positionX}px`;
          infoDiv.style.right = 'auto';
        } else if (nodeScreenPos.x - infoBoxWidth - 50 >= 0) {
          // 节点左侧有足够空间
          positionX = nodeScreenPos.x - infoBoxWidth - 30;
          infoDiv.style.left = `${positionX}px`;
          infoDiv.style.right = 'auto';
        } else {
          // 使用固定位置，靠右显示
          infoDiv.style.left = 'auto';
          infoDiv.style.right = '20px';
        }
        
        // 垂直位置计算
        const halfInfoBoxHeight = infoBoxHeight / 2;
        if (nodeScreenPos.y - halfInfoBoxHeight >= 20 && nodeScreenPos.y + halfInfoBoxHeight <= containerHeight - 20) {
          // 以节点为中心显示
          positionY = nodeScreenPos.y - halfInfoBoxHeight;
          infoDiv.style.top = `${positionY}px`;
        } else if (nodeScreenPos.y + infoBoxHeight + 40 <= containerHeight) {
          // 节点下方显示
          positionY = nodeScreenPos.y + 20;
          infoDiv.style.top = `${positionY}px`;
        } else if (nodeScreenPos.y - infoBoxHeight - 40 >= 0) {
          // 节点上方显示
          positionY = nodeScreenPos.y - infoBoxHeight - 20;
          infoDiv.style.top = `${positionY}px`;
        } else {
          // 垂直居中显示
          infoDiv.style.top = '20px';
        }
        
        // 确保信息框可见
        infoDiv.style.visibility = 'visible';
        infoDiv.style.opacity = '1';
      };

      // 将信息框添加到容器中
      chartContainer.value.appendChild(infoDiv);
      
      // 计算并设置最佳位置
      setTimeout(calculateOptimalPosition, 50);
    };

    const resetView = () => {
      graph.cameraPosition({ x: 0, y: 0, z: 1000 }, { x: 0, y: 0, z: 0 }, 2000);
      selectedNode.value = null;
      searchQuery.value = '';

      // 移除信息框
      const existingInfo = document.querySelector('.dynamic-node-info');
      if (existingInfo) {
        existingInfo.remove();
      }
    };

    onMounted(async () => {
      console.log('组件挂载开始...');
      const data = await loadData();
      if (!data) {
        console.error('数据加载失败，无法初始化图形');
        return;
      }

      console.log('开始初始化3D图形...');
      try {

      graph = ForceGraph3D()(chartContainer.value)
        .graphData(data)
        .backgroundColor('#fbf2f1')
        .nodeLabel(node => node.name)
        .nodeAutoColorBy('group')
        .nodeThreeObject(node => {
          const group = new THREE.Group();

          const sprite = new SpriteText(node.name);
          sprite.color = '#000000';
          sprite.textHeight = 8;
          sprite.position.set(0, 12, 0);
          group.add(sprite);

          const sphereGeometry = new THREE.SphereGeometry(5, 16, 16);
          const sphereMaterial = new THREE.MeshStandardMaterial({
            color: node.color || '#69b3a2',
            emissive: node.color || '#69b3a2',
            emissiveIntensity: 0.5,
            metalness: 0.7,
            roughness: 0.3
          });
          const sphere = new THREE.Mesh(sphereGeometry, sphereMaterial);
          group.add(sphere);

          return group;
        })
        .linkDirectionalArrowLength(3.5)
        .linkDirectionalArrowRelPos(1)
        .linkCurvature(0.25)
        .linkColor(link => link.type === 'Composition' ? '#FF69B4' : link.type === 'Generalization' ? '#0000FF' : '#999999')
        .linkOpacity(1)
        .linkWidth(1)
        .onNodeHover(node => {
          chartContainer.value.style.cursor = node ? 'pointer' : '';
        })
        .onNodeClick(node => {
          focusOnNode(node);
          selectedNode.value = node;
          displayNodeInfo(node);
        });

      const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
      graph.scene().add(ambientLight);

      const pointLight = new THREE.PointLight(0xffffff, 0.8);
      graph.camera().add(pointLight);

      graph.cameraPosition({ x: 0, y: 0, z: 1000 });
      
      console.log('3D图形初始化完成');
      } catch (error) {
        console.error('3D图形初始化失败:', error);
      }
    });

    onUnmounted(() => {
      if (graph) {
        graph._destructor();
      }
    });

    return {
      chartContainer,
      selectedNode,
      resetView,
      searchQuery,
      handleSearch,
      isExactSearch,
      toggleSearchMode
    };
  }
};
</script>

<style>
.diagram-container {
  position: relative;
  width: 100%;
  height: 100vh;
}

.chart {
  width: 100%;
  height: 100%;
}

.controls {
  position: absolute;
  top: 10px;
  left: 10px;
  background: rgba(0, 0, 0, 0.5);
  color: #FFFFFF;
  padding: 10px;
  border-radius: 5px;
}

.reset-button {
  padding: 5px 10px;
  background-color: #1E90FF;
  color: white;
  border: none;
  border-radius: 3px;
  cursor: pointer;
}

.reset-button:hover {
  background-color: #104E8B;
}



@keyframes fadeIn {
  to {
    opacity: 1;
  }
}


.search-container {
  position: absolute;
  top: 20px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 1000;
}

.search-input {
  padding: 8px 12px;
  width: 250px;
  font-size: 14px;
  border: 2px solid #4682B4;
  border-radius: 20px;
  background-color: rgba(255, 255, 255, 0.8);
  color: #333;
  transition: all 0.3s ease;
}

.search-input:focus {
  outline: none;
  box-shadow: 0 0 10px rgba(70, 130, 180, 0.5);
  background-color: white;
}

.search-input::placeholder {
  color: #999;
}

.toggle-button {
  padding: 8px 16px;
  background-color: #4CAF50;
  color: white;
  border: none;
  border-radius: 20px;
  cursor: pointer;
  font-size: 14px;
  transition: background-color 0.3s ease;
  margin-right: 10px;
}

.toggle-button:hover {
  background-color: #45a049;
}

/* 调整控制面板样式以适应新按钮 */
.control-panel {
  position: absolute;
  top: 20px;
  left: 20px;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  flex-wrap: wrap;
  gap: 10px;
  z-index: 1000;
}

/* ... other styles ... */

.dynamic-node-info {
  position: absolute;
  background-color: rgba(240, 248, 255, 0.95);
  color: #333333;
  padding: 15px;
  border-radius: 10px;
  max-width: 600px;
  width: 600px;
  max-height: 80vh; /* 限制最大高度为视口高度的80% */
  font-size: 14px;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.15);
  overflow: auto; /* 允许内容溢出时出现滚动条 */
  border: 2px solid #4682B4;
  backdrop-filter: blur(8px);
  z-index: 1000;
  pointer-events: auto;
  /* 初始状态为不可见，由JavaScript控制 */
  visibility: visible;
  opacity: 1;
  transition: opacity 0.3s ease-in-out;
}

.dynamic-node-info h4 {
  margin: 0 0 12px 0;
  font-size: 22px;
  color: #2c3e50;
  border-bottom: 2px solid #3498db;
  padding-bottom: 8px;
}

.attributes-section,
.links-section {
  margin-bottom: 15px;
  background-color: rgba(255, 255, 255, 0.7);
  border-radius: 8px;
  padding: 10px;
}

.attributes-section h5,
.links-section h5 {
  font-size: 18px;
  margin-bottom: 8px;
  color: #2980b9;
}

.dynamic-node-info ul {
  list-style: none;
  padding: 0;
  margin: 0;
}



.dynamic-node-info li:hover {
  background-color: rgba(189, 195, 199, 0.8);
}

.dynamic-node-info li::before {
  content: "• ";
  color: #3498db;
  font-weight: bold;
  margin-right: 5px;
}

.relationship-graph {
  margin-top: 15px;
  background-color: rgba(255, 255, 255, 0.8);
  border-radius: 8px;
  padding: 10px;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.1);
}

.relationship-details {
  margin-top: 10px;
  background-color: rgba(255, 255, 255, 0.8);
  border-radius: 8px;
  padding: 10px;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.1);
}

.relationship-details h6 {
  font-size: 16px;
  margin-bottom: 8px;
  color: #2980b9;
  border-bottom: 1px solid #3498db;
  padding-bottom: 4px;
}

.relationship-details ul {
  list-style: none;
  padding: 0;
  margin: 0;
}

.relationship-details li {
  padding: 6px 0;
  border-bottom: 1px solid rgba(189, 195, 199, 0.3);
}

.relationship-details li:last-child {
  border-bottom: none;
}

.relationship-type {
  background-color: #3498db;
  color: white;
  padding: 2px 8px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: bold;
  margin-right: 8px;
}

.dynamic-node-info-content {
  padding: 15px;
  overflow-y: auto;
  /* 添加垂直滚动条 */
  flex-grow: 1;
  /* 允许内容区域增长以填充可用空间 */
}

/* 自定义滚动条样式 */
.dynamic-node-info-content::-webkit-scrollbar {
  width: 8px;
}

.dynamic-node-info-content::-webkit-scrollbar-track {
  background: #f1f1f1;
}

.dynamic-node-info-content::-webkit-scrollbar-thumb {
  background: #888;
  border-radius: 4px;
}

.dynamic-node-info-content::-webkit-scrollbar-thumb:hover {
  background: #555;
}

/* 添加一些动画效果 */
@keyframes fadeIn {
  from {
    opacity: 0;
  }

  to {
    opacity: 1;
  }
}

.dynamic-node-info {
  animation: fadeIn 0.3s ease-out;
}
</style>