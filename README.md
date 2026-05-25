# Smart Warehouse 3D 🏭

A modern, high-performance 3D warehouse management and pathfinding visualization tool built with **Three.js**. This project simulates an automated warehouse environment featuring AGV robots, rack management, and intelligent route planning.

![Screenshot](https://via.placeholder.com/1200x600?text=Smart+Warehouse+3D+Visualization)

## 🚀 Tính năng chính (Key Features)

- **Trực quan hóa 3D (3D Visualization):**
  - Môi trường kho hàng chi tiết với sàn bê tông, hệ thống chiếu sáng ban ngày và hiệu ứng sương mù.
  - Quản lý kệ hàng (Racks), Pallet và hàng hóa theo khu vực (Khu A, B, C).
  - Tích hợp **InstancedMesh** để tối ưu hóa hiệu suất, hỗ trợ hàng ngàn đối tượng cùng lúc.

- **Robot AGV & Mô phỏng (AGV Robots & Simulation):**
  - Hệ thống robot AGV tự động di chuyển theo lộ trình định sẵn.
  - Tùy chỉnh tốc độ robot và trạng thái hoạt động trực thời.

- **Lập lộ trình thông minh (Intelligent Route Planning):**
  - Thuật toán **A\*** (A-star) tìm đường đi ngắn nhất giữa các kệ hàng, tránh vật cản.
  - Giải bài toán người giao hàng (**TSP**) bằng phương pháp **Nearest Neighbor** kết hợp **2-opt** để tối ưu thứ tự lấy hàng.
  - Chế độ mô phỏng lộ trình với thanh tiến trình và hướng dẫn chi tiết.

- **Giao diện người dùng hiện đại (Modern UI/UX):**
  - Bảng điều khiển (Sidebar) tùy chỉnh hiển thị, ánh sáng và lớp dữ liệu.
  - Bản đồ thu nhỏ (**Minimap**) thời gian thực.
  - Hệ thống Tooltip hiển thị thông tin chi tiết từng pallet (loại hàng, công suất, vị trí).
  - Điều khiển camera linh hoạt (Isometric, Top, Front, Side).

## 🛠 Công nghệ sử dụng (Tech Stack)

- **Core:** HTML5, CSS3 (Vanilla), JavaScript (ES6+ Modules).
- **3D Engine:** [Three.js](https://threejs.org/) (WebGL).
- **Controls:** OrbitControls.
- **Algorithms:** A* Pathfinding (8-directional), TSP Optimization (Nearest Neighbor + 2-opt refinement).
- **Fonts:** Inter (Google Fonts).

## 📂 Cấu trúc dự án (Project Structure)

- `index.html`: Chứa toàn bộ logic ứng dụng, shader và giao diện.
- `three.module.min.js`: Thư viện lõi Three.js.
- `OrbitControls.js`: Module điều khiển camera.
- `package.json`: Quản lý dependencies (Three.js).

## 🏃 Hướng dẫn chạy dự án (How to Run)

Vì dự án sử dụng ES Modules, bạn cần chạy qua một máy chủ local (local server) để tránh lỗi CORS.

1.  **Cách 1: Sử dụng Live Server (VS Code Extension)**
    - Mở thư mục dự án trong VS Code.
    - Click chuột phải vào `index.html` chọn "Open with Live Server".

2.  **Cách 2: Sử dụng `http-server` (Node.js)**
    ```bash
    npx http-server .
    ```
    Sau đó mở `http://localhost:8080`.

3.  **Cách 3: Sử dụng Python**
    ```bash
    python3 -m http.server
    ```
    Sau đó mở `http://localhost:8000`.

## 🎮 Điều khiển (Controls)

| Thao tác | Chức năng |
| :--- | :--- |
| **Chuột trái (Kéo)** | Xoay camera (Rotate) |
| **Chuột phải (Kéo)** | Di chuyển camera (Pan) |
| **Cuộn chuột** | Phóng to/Thu nhỏ (Zoom) |
| **Click vào kệ** | Xem thông tin chi tiết hàng hóa |
| **Bấm "Lộ trình"** | Mở bảng lập kế hoạch vận chuyển |

---
*Phát triển bởi Đỗ Chúc Đạt Trần - Đội ngũ Antigravity (Google Deepmind).*
