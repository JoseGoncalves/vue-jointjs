<template>
    <div ref="canvasContainer"></div>
</template>

<script>
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';


export default {
    data() {
        return {
            graphData: null,
            scene: null,
            camera: null,
            renderer: null,
            controls: null,
            nodes: [],
            links: [],
        };
    },
    mounted() {
        this.fetchData();
        this.initThree();
        this.createGraph(graphData); // 使用导入的数据创建图形
        this.animate();
    },
    methods: {
        async fetchData() {
            const response = await fetch('/data/data_2.json');
            this.graphData = await response.json();
            this.createGraph(this.graphData); // 在数据加载完成后创建图形
        },
        initThree() {
            this.scene = new THREE.Scene();
            this.camera = new THREE.PerspectiveCamera(75, this.$refs.canvasContainer.clientWidth / this.$refs.canvasContainer.clientHeight, 0.1, 1000);
            this.renderer = new THREE.WebGLRenderer();
            this.renderer.setSize(this.$refs.canvasContainer.clientWidth, this.$refs.canvasContainer.clientHeight);
            this.$refs.canvasContainer.appendChild(this.renderer.domElement);

            this.controls = new OrbitControls(this.camera, this.renderer.domElement);
            this.camera.position.z = 5;
        },
        createGraph() {
            const nodesData = this.graphData.entities;
            const linksData = this.graphData.relationships;

            // 创建节点
            nodesData.forEach(nodeData => {
                const geometry = new THREE.SphereGeometry(0.1, 32, 32);
                const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
                const node = new THREE.Mesh(geometry, material);
                node.userData = { ...nodeData }; // 存储节点数据
                node.position.set(Math.random() * 4 - 2, Math.random() * 4 - 2, 0); // 随机位置
                this.nodes.push(node);
                this.scene.add(node);
            });

            // 创建连接
            linksData.forEach(linkData => {
                const sourceNode = this.nodes.find(node => node.userData.id === linkData.source);
                const targetNode = this.nodes.find(node => node.userData.id === linkData.target);

                if (sourceNode && targetNode) { // 确保节点存在
                    const geometry = new THREE.BufferGeometry().setFromPoints([sourceNode.position, targetNode.position]);
                    const material = new THREE.LineBasicMaterial({ color: this.getLinkColor(linkData.type) });
                    const link = new THREE.Line(geometry, material);
                    this.links.push(link);
                    this.scene.add(link);
                }
            });
        },
        getLinkColor(type) {
            switch (type) {
                case 'Composition':
                case 'Generalization':
                    return 0xff0000; // 红色表示有影响关系
                case 'Association':
                default:
                    return 0xaaaaaa; // 灰色表示无影响关系
            }
        },
        animate() {
            requestAnimationFrame(this.animate);
            this.controls.update();
            this.renderer.render(this.scene, this.camera);

            // 模拟影响传播 (简化示例)
            this.nodes.forEach(node => {
                if (node.userData.influenced) {
                    node.material.color.set(0xff0000); // 受影响节点变红

                    // 传播影响到连接的节点 (仅限 Composition 和 Generalization)
                    this.links.forEach(link => {
                        const connectedNode = link.geometry.attributes.position.array[0] === node.position.x ?
                            this.nodes.find(n => n.position.x === link.geometry.attributes.position.array[3]) :
                            this.nodes.find(n => n.position.x === link.geometry.attributes.position.array[0]);

                        if (connectedNode && ['Composition', 'Generalization'].includes(this.graphData.relationships.find(r =>
                            (r.source === node.userData.id && r.target === connectedNode.userData.id) ||
                            (r.target === node.userData.id && r.source === connectedNode.userData.id)
                        ).type)) {
                            connectedNode.userData.influenced = true;
                        }
                    });
                }
            });
        },
    },
};
</script>