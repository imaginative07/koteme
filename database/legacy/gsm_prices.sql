-- phpMyAdmin SQL Dump
-- version 5.2.0
-- https://www.phpmyadmin.net/
--
-- Host: 127.0.0.1:3306
-- Generation Time: Nov 03, 2024 at 02:46 PM
-- Server version: 8.0.31
-- PHP Version: 8.0.26

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
START TRANSACTION;
SET time_zone = "+00:00";


/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;

--
-- Database: `quotation`
--

-- --------------------------------------------------------

--
-- Table structure for table `gsm_prices`
--

DROP TABLE IF EXISTS `gsm_prices`;
CREATE TABLE IF NOT EXISTS `gsm_prices` (
  `id` int NOT NULL AUTO_INCREMENT,
  `paper_quality` varchar(50) NOT NULL,
  `paper_price_per_kg` decimal(10,2) NOT NULL,
  `userId` int NOT NULL,
  `uniqid` varchar(90) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=MyISAM AUTO_INCREMENT=10 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

--
-- Dumping data for table `gsm_prices`
--

INSERT INTO `gsm_prices` (`id`, `paper_quality`, `paper_price_per_kg`, `userId`, `uniqid`) VALUES
(1, 'Art paper', '3.00', 15, '998469a09ead07de63e698e5e7928241'),
(2, 'Maplitho', '80.00', 15, ''),
(3, 'Duplex', '70.00', 15, ''),
(4, 'Duplex Greyback', '65.00', 15, ''),
(5, 'Cyber xl', '80.00', 15, ''),
(6, 'Emami', '75.00', 15, ''),
(7, 'Golden Kraft', '75.00', 15, ''),
(8, 'Natural Kraft', '55.00', 15, ''),
(9, 'Chromo Art Paper', '85.00', 15, '');
COMMIT;

/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
