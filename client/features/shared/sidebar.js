/**
 * Sidebar Component - Reusable
 * Creates and injects sidebar HTML into the page
 * 
 * @param {string|object} activeItem - Active menu item identifier
 *   - String: Text content or href to match (e.g., "様式３" or "/template1")
 *   - Object: { href: "/template1", text: "様式３" } for more control
 */
export async function loadSidebar(activeItem = null) {
  // Find the layout container (support both .layout and .container-main)
  let layout = document.querySelector('.layout');
  if (!layout) {
    // Try to find container-main and wrap it in layout
    const containerMain = document.querySelector('.container-main');
    if (containerMain) {
      // Create layout wrapper
      layout = document.createElement('div');
      layout.className = 'layout';
      
      // Wrap container-main in layout
      const parent = containerMain.parentNode;
      parent.insertBefore(layout, containerMain);
      layout.appendChild(containerMain);
      
      // Adjust container-main to work with sidebar layout
      containerMain.style.flex = '1';
      containerMain.style.overflowY = 'auto';
      containerMain.style.height = '100vh';
    } else {
      console.error('Layout or container-main not found');
      return;
    }
  }
  
  // Remove existing sidebar if any
  const existingSidebar = document.getElementById('sidebar');
  if (existingSidebar) {
    existingSidebar.remove();
  }
  
  // Check if user is admin
  let isAdminUser = false;
  try {
    const { isAdminSync } = await import("/features/shared/adminUtils.js");
    isAdminUser = isAdminSync();
    
    // If sync check fails, try async check
    if (!isAdminUser) {
      const { isAdmin } = await import("/features/shared/adminUtils.js");
      isAdminUser = await isAdmin();
    }
  } catch (error) {
    console.warn("Could not check admin status:", error);
  }

  // Load sidebar HTML from file
  let sidebar = null;
  try {
    const response = await fetch("/features/shared/sidebar.html");
    const html = await response.text();
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = html.trim();
    sidebar = tempDiv.querySelector('.sidebar');
  } catch (error) {
    console.error('Failed to load sidebar HTML:', error);
    return;
  }

  if (!sidebar) {
    console.error('Failed to create sidebar element');
    return;
  }

  // Add admin link when applicable
  if (isAdminUser) {
    const menu = sidebar.querySelector('.menu');
    if (menu && !menu.querySelector('a[data-menu-item="admin"]')) {
      const adminLink = document.createElement('a');
      adminLink.href = "/admin";
      adminLink.setAttribute('data-menu-item', 'admin');
      adminLink.innerHTML = '<i class="ri-admin-line"></i> 管理者';
      menu.appendChild(adminLink);
    }
  }
  
  // Set active menu item if provided
  if (activeItem) {
    const menuLinks = sidebar.querySelectorAll('.menu a');
    menuLinks.forEach(link => {
      link.classList.remove('active');
      
      // Handle different activeItem formats
      if (typeof activeItem === 'string') {
        const linkText = link.textContent.trim();
        const linkHref = link.getAttribute('href') || '';
        const menuItem = link.getAttribute('data-menu-item');
        
        // Prefer exact menuItem match (avoids "data" matching "accumulated-data")
        const menuMatch = menuItem === activeItem;
        // Exact href match or path-prefix (avoids "data" in "/accumulated-data")
        const hrefMatch = linkHref === activeItem || 
          linkHref === `/${activeItem}` || 
          linkHref.startsWith(`/${activeItem}/`);
        const textMatch = linkText.includes(activeItem);
        
        if (menuMatch || hrefMatch || textMatch) {
          link.classList.add('active');
        }
      } else if (typeof activeItem === 'object') {
        const linkHref = link.getAttribute('href');
        const linkText = link.textContent.trim();
        if ((activeItem.href && linkHref === activeItem.href) ||
            (activeItem.text && linkText.includes(activeItem.text))) {
          link.classList.add('active');
        }
      }
    });
  }
  
  // Insert sidebar at the beginning of layout
  layout.insertBefore(sidebar, layout.firstChild);
  
  // Initialize sidebar toggle functionality
  initializeSidebarToggle();
}

function initializeSidebarToggle() {
  // Ensure body has sidebar-collapsed class
  if (!document.body.classList.contains('sidebar-collapsed')) {
    document.body.classList.add('sidebar-collapsed');
  }
  
  // Wait a bit to ensure DOM is ready
  setTimeout(() => {
    const closeOpenDropdowns = () => {
      // Reuse global dropdown closer when available (used by template pages).
      if (typeof window.closeAllDropdowns === 'function') {
        try {
          window.closeAllDropdowns(null);
        } catch (error) {
          console.warn('Failed to close dropdowns via closeAllDropdowns:', error);
        }
      }

      // Fallback for pages with local/custom dropdown implementations.
      document.querySelectorAll('.form-field.open').forEach((field) => {
        field.classList.remove('open');
      });
      document.querySelectorAll('.dropdown.show').forEach((dropdown) => {
        dropdown.classList.remove('show');
      });
      document.querySelectorAll('[aria-expanded="true"]').forEach((el) => {
        el.setAttribute('aria-expanded', 'false');
      });

      // Notify page-specific scripts to close any custom floating dropdowns.
      document.dispatchEvent(new CustomEvent('sidebar:toggled'));
    };

    const toggleBtn = document.getElementById('sidebarToggleBtn');
    if (toggleBtn) {
      // Remove existing event listeners by cloning
      const newToggleBtn = toggleBtn.cloneNode(true);
      toggleBtn.parentNode.replaceChild(newToggleBtn, toggleBtn);
      
      // Handle both click and touch events for mobile compatibility
      const handleToggle = (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeOpenDropdowns();
        document.body.classList.toggle('sidebar-collapsed');
      };
      
      newToggleBtn.addEventListener('click', handleToggle);
      newToggleBtn.addEventListener('touchend', handleToggle, { passive: false });
      
      // Prevent default touch behavior to avoid conflicts
      newToggleBtn.addEventListener('touchstart', (e) => {
        e.stopPropagation();
      }, { passive: true });
    }
    
    // Also handle logo click toggle
    const logoToggle = document.getElementById('sidebarToggle');
    if (logoToggle) {
      const newLogoToggle = logoToggle.cloneNode(true);
      logoToggle.parentNode.replaceChild(newLogoToggle, logoToggle);
      
      // Handle both click and touch events for mobile compatibility
      const handleLogoToggle = (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeOpenDropdowns();
        document.body.classList.toggle('sidebar-collapsed');
      };
      
      newLogoToggle.addEventListener('click', handleLogoToggle);
      newLogoToggle.addEventListener('touchend', handleLogoToggle, { passive: false });
      
      // Prevent default touch behavior to avoid conflicts
      newLogoToggle.addEventListener('touchstart', (e) => {
        e.stopPropagation();
      }, { passive: true });
    }
  }, 50);
}
